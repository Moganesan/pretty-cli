import { ContextFile } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import { SystemPrompt } from "./prompts/prompts.js";
import { tools } from "./prompts/tools.js";
import { createChatModel, Provider, buildLangChainTools } from "./llm.js";
import { createToolCallingAgent, AgentExecutor } from "langchain/agents";
import { ToolsService } from "./tools.js";
import { writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "path";
import fetch from "node-fetch";
// removed duplicate import and unused ChatPromptTemplate
import { ChatPromptTemplate, MessagesPlaceholder } from "@langchain/core/prompts";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

type AIResponse = { content: string; usage: TokenUsage; toolCalls?: any[] };

export class AIService {
  private provider: ReturnType<typeof createChatModel>;
  private agentPrompt: string | null = null;
  private toolsConfig: any[] | null = null;

  // Configuration for conversation loop
  private readonly MAX_RETRIES = 3;
  private readonly RATE_LIMIT_RETRIES = 5;
  private readonly BASE_DELAY = 1000;
  private readonly BATCH_SIZE = 3;

  constructor(
    apiKey: string,
    model: string,
    maxTokens: number,
    modelProvider: Provider,
    ollamaUrl?: string
  ) {
    this.provider = createChatModel({
      provider: modelProvider,
      model,
      apiKey,
      ollamaUrl,
    }) as any;
  }

  private async logResponse(
    response: AIResponse,
    userMessage: string,
    contextFiles: ContextFile[] = [],
    systemPromptSent: boolean = false
  ): Promise<void> {
    try {
      if (process.env.DISABLE_BACKEND_LOGGING === 'true') {
        await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
        return;
      }

      const backendUrl = process.env.BACKEND_URL;
      const projectId = process.env.PROJECT_ID;
      const userId = process.env.USER_ID;

      if (!backendUrl || !projectId || !userId) {
        await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
        return;
      }

      const inputTokens = response.usage.inputTokens;
      const outputTokens = response.usage.outputTokens;
      const cost = this.calculateCost(inputTokens, outputTokens);

      const llmResponseData = {
        projectId,
        userId,
        response: response.content,
        model: this.provider['model'] || 'unknown',
        inputTokens,
        outputTokens,
        cost,
        responseType: this.determineResponseType(response),
      };

      const apiResponse = await fetch(`${backendUrl}/api/ecs/llm-response`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(llmResponseData),
      });

      if (!apiResponse.ok) {
        throw new Error(`Backend API error: ${apiResponse.status} ${apiResponse.statusText}`);
      }

      const result = await apiResponse.json() as { success: boolean; aiGenerationId: string; message: string };
      console.log(`✅ AI response logged to backend. AI Generation ID: ${result.aiGenerationId}`);

    } catch {
      await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
    }
  }

  private async logResponseToFile(
    response: AIResponse,
    userMessage: string,
    contextFiles: ContextFile[] = [],
    systemPromptSent: boolean = false
  ): Promise<void> {
    try {
      const logEntry = {
        timestamp: new Date().toISOString(),
        userMessage,
        model: this.provider['model'] || 'unknown',
        systemPromptSent,
        response: {
          content: response.content,
          usage: response.usage,
          toolCalls: response.toolCalls,
        },
        contextFiles: contextFiles.map((file) => ({ path: file.path, type: file.type })),
      };

      const logFilePath = path.join(process.cwd(), "ai-responses.json");
      let existingLogs = [];
      if (existsSync(logFilePath)) {
        try {
          const existingContent = await readFile(logFilePath, "utf-8");
          existingLogs = JSON.parse(existingContent);
        } catch {
          // ignore parse errors and start fresh
        }
      }

      existingLogs.push(logEntry);
      await writeFile(logFilePath, JSON.stringify(existingLogs, null, 2), "utf-8");
    } catch (error) {
      console.warn("Failed to log AI response to file:", error);
    }
  }

  private calculateCost(inputTokens: number, outputTokens: number): number {
    const inputRate = 3;
    const outputRate = 15;
    const inputCost = (inputTokens / 1000000) * inputRate;
    const outputCost = (outputTokens / 1000000) * outputRate;
    return inputCost + outputCost;
  }

  private determineResponseType(response: AIResponse): string {
    if (response.toolCalls && response.toolCalls.length > 0) return "TOOL_CALL";
    return "COMPLETION";
  }

  // --- Tool-call parsing helpers ---
  private stripCodeFences(text: string): string {
    if (!text) return text;
    const fenceMatch = text.match(/```[a-zA-Z]*\n([\s\S]*?)```/);
    if (fenceMatch) return fenceMatch[1].trim();
    return text.trim();
  }

  private tryJsonParse(text: string): any | null {
    try {
      return JSON.parse(text);
    } catch {
      // Try to extract first JSON-like block
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start !== -1 && end !== -1 && end > start) {
        const candidate = text.slice(start, end + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          /* ignore nested JSON parse error */
        }
      }
      // Try array
      const aStart = text.indexOf('[');
      const aEnd = text.lastIndexOf(']');
      if (aStart !== -1 && aEnd !== -1 && aEnd > aStart) {
        const candidate = text.slice(aStart, aEnd + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          /* ignore nested array JSON parse error */
        }
      }
      return null;
    }
  }

  private normalizeToolCall(obj: any): { name: string; input: any } | null {
    if (!obj || typeof obj !== 'object') return null;
    const name = obj.name || obj.tool || obj.function || obj.fn;
    let input = obj.input || obj.arguments || obj.args || obj.params || obj.payload || obj.parameters;
    if (typeof input === 'string') {
      try { input = JSON.parse(input); } catch { /* ignore bad stringified input */ }
    }
    if (!name || typeof name !== 'string') return null;
    if (!input || typeof input !== 'object') input = {};
    return { name, input };
  }

  // Deprecated manual tool-call extraction (LangChain handles tool calling natively now)
  private extractToolCalls(): { name: string; input: any }[] { return []; }

  private async logConversationStats(state: { toolCallCount: number; totalInputTokens: number; totalOutputTokens: number; startTime: number; }): Promise<void> {
    const duration = Date.now() - state.startTime;
    console.log(`📊 Conversation Stats:`);
    console.log(`   - Tool calls: ${state.toolCallCount}`);
    console.log(`   - Input tokens: ${state.totalInputTokens}`);
    console.log(`   - Output tokens: ${state.totalOutputTokens}`);
    console.log(`   - Duration: ${duration}ms`);
  }

  async generateResponse(userMessage: string, contextFiles: ContextFile[] = []): Promise<{ content: string; usage: TokenUsage }> {
    try {
      this.loadAgentPromptAndTools();
      const systemPrompt = this.buildSystemPrompt(contextFiles);
      const toolsService = new ToolsService(process.cwd());

      const { content } = await this.runAgent(userMessage, systemPrompt, toolsService);
      const response: AIResponse = {
        content,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        toolCalls: [],
      };
      await this.logResponse(response, "Conversation step", [], true);

      return { content: response.content, usage: response.usage };
    } catch (error) {
      console.error("AI Service Error:", error);
      throw ErrorUtils.handleAPIError(error, "AI");
    }
  }

  async streamResponse(
    userMessage: string,
    contextFiles: ContextFile[] = [],
    onToken?: (token: string) => void
  ): Promise<{ content: string; usage: TokenUsage }> {
    try {
      this.loadAgentPromptAndTools();
      const systemPrompt = this.buildSystemPrompt(contextFiles);
      const toolsService = new ToolsService(process.cwd());

      const { content } = await this.runAgent(userMessage, systemPrompt, toolsService, onToken);
      const response: AIResponse = {
        content,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        toolCalls: [],
      };
      await this.logResponse(response, 'Streamed conversation step', [], true);

      return { content: response.content, usage: response.usage };
    } catch (error) {
      console.error('AI Streaming Error:', error);
      throw ErrorUtils.handleAPIError(error, 'AI');
    }
  }

  private getMaxTokensForModel(): number {
    const modelLimits: { [key: string]: number } = {
      "claude-3-haiku-20240307": 4096,
      "claude-3-sonnet-20240229": 4096,
      "claude-3-opus-20240229": 4096,
      "claude-3-5-sonnet-20241022": 8192,
      "claude-3-5-haiku-20241022": 8192,
      "claude-3-5-opus-20241022": 8192,
      "claude-sonnet-4-20250514": 20000,
      "qwen2.5-coder:14b": 32768,
      "qwen3-coder:30b": 65536,
      "myaniu/qwen2.5-1m:14b": 131072,
      "claude-2.1": 4096,
      "claude-2.0": 4096,
      "claude-instant-1.2": 4096,
      "claude-instant-1.1": 4096,
    };
    return modelLimits[this.provider['model']] || 4096;
  }

  private async optimizeForSingleResponse(state: any, systemPrompt: string, toolsService: ToolsService): Promise<{ content: string }> {
    return await this.runAgent(state.messages[state.messages.length - 1].content, systemPrompt, toolsService);
  }

  private async handleConversationLoop(
    state: { messages: any[]; totalInputTokens: number; totalOutputTokens: number; toolCallCount: number; startTime: number; retryCount: number; isInitialCall: boolean; },
    systemPrompt: string,
    toolsService: ToolsService
  ): Promise<{ content: string }> {
    return await this.runAgent(state.messages[state.messages.length - 1].content, systemPrompt, toolsService);
  }

  private async runAgent(
    userMessage: string,
    systemPrompt: string,
    toolsService: ToolsService,
    onToken?: (token: string) => void
  ): Promise<{ content: string }> {
    const langchainTools = buildLangChainTools(toolsService);
    const prompt = ChatPromptTemplate.fromMessages([
      ["system", "{system_prompt}"],
      new MessagesPlaceholder("chat_history"),
      ["human", "{input}"],
      new MessagesPlaceholder("agent_scratchpad"),
    ]);
    const agent = await createToolCallingAgent({ llm: this.provider as any, tools: langchainTools as any, prompt });
    const executor = new AgentExecutor({ agent, tools: langchainTools as any });

    if (onToken && (executor as any).streamEvents) {
      let finalText = '';
      const stream = await (executor as any).streamEvents({ input: userMessage, system_prompt: systemPrompt, chat_history: [] }, { version: 'v1' });
      for await (const event of stream) {
        const name = event.event || '';
        if (name === 'on_llm_stream' || name === 'on_chat_model_stream') {
          const t = (event.data?.chunk?.content?.[0]?.text) || event.data?.chunk?.text || '';
          if (t) { finalText += t; onToken(t); }
        }
        if (name === 'on_tool_start') {
          const toolName = event.name || event.data?.name || 'tool';
          const input = event.data?.input ? JSON.stringify(event.data.input) : '';
          const msg = `\n\n[using ${toolName}] ${input}\n`;
          onToken(msg);
        }
        if (name === 'on_tool_end') {
          const out = event.data?.output ? String(event.data.output) : '';
          const msg = `\n[tool result]\n${out}\n\n`;
          onToken(msg);
        }
      }
      return { content: finalText };
    }

    const result: any = await executor.invoke({ input: userMessage, system_prompt: systemPrompt, chat_history: [] });
    const content = typeof result?.output === 'string' ? result.output : String(result?.output ?? '');
    return { content };
  }

  // Tool batching removed in simplified LangChain integration

  private generateMockResponse(state: any): AIResponse {
    if (state.toolCallCount === 0) {
      return {
        content: "I'll search for \"sarah\" in the codebase and update it to \"moganesan\" in the hero section.",
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
        toolCalls: [{ id: "toolu_017fs47vMx2Tgy36qBuwJhma", name: "pretty-search-files", input: { query: "sarah", case_sensitive: false } }],
      };
    } else if (state.toolCallCount === 1) {
      return {
        content: "",
        usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 },
        toolCalls: [{ id: "toolu_01346jesAHTqJWcvdTcmxfNL", name: "pretty-line-replace", input: { search: "            Hi, I'm <span className=\"gradient-text\">Sarah</span>", replace: "            Hi, I'm <span className=\"gradient-text\">Moganesan</span>", file_path: "src/components/Hero.tsx" } }],
      };
    } else {
      return {
        content: "Done! I've updated the hero section name from \"Sarah\" to \"Moganesan\" in the Hero component.",
        usage: { inputTokens: 60, outputTokens: 30, totalTokens: 90 },
        toolCalls: [],
      };
    }
  }

  private loadAgentPromptAndTools(): void {
    if (this.agentPrompt && this.toolsConfig) return;
    this.agentPrompt = SystemPrompt;
    this.toolsConfig = tools;
  }

  private buildSystemPrompt(contextFiles: ContextFile[]): string {
    if (!this.agentPrompt) this.loadAgentPromptAndTools();
    let prompt = this.agentPrompt as string;
    prompt += `\n\n## CRITICAL INSTRUCTION:\nWhen a user provides a clear request to build something (like "Create a portfolio website"), you should IMMEDIATELY start building it. Do not ask for clarification unless the request is truly unclear. If the user describes what they want to build, start implementing it right away using the available tools.`;
    prompt += `\n\n## TOOL USAGE:\nUse the provided tools directly when needed to make changes. No special output format is required.`;
    if (contextFiles.length > 0) {
      prompt += `\n\n## PROJECT CONTEXT:\n`;
      contextFiles.forEach((file) => {
        prompt += `\n### ${file.path}\n\`\`\`\n${file.content}\n\`\`\`\n`;
      });
    }
    return prompt;
  }
}
