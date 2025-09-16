import { ContextFile } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import { SystemPrompt } from "./prompts/prompts.js";
import { tools } from "./prompts/tools.js";
import { BaseAIProvider, OllamaProvider, AnthropicProvider, AIResponse, ToolCall, ToolResult } from "./ai-providers/index.js";
import { writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "path";
import fetch from "node-fetch";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export class AIService {
  private provider: BaseAIProvider;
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
    modelProvider: 'local' | 'remote',
    ollamaUrl?: string
  ) {
    // Initialize the appropriate provider based on modelProvider
    if (modelProvider === 'local') {
      this.provider = new OllamaProvider(model, maxTokens, ollamaUrl);
    } else {
      this.provider = new AnthropicProvider(apiKey, model, maxTokens);
    }
  }

  private async logResponse(
    response: AIResponse,
    userMessage: string,
    contextFiles: ContextFile[] = [],
    systemPromptSent: boolean = false
  ): Promise<void> {
    try {
      // Check if backend logging is disabled
      if (process.env.DISABLE_BACKEND_LOGGING === 'true') {
        await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
        return;
      }

      // Get environment variables
      const backendUrl = process.env.BACKEND_URL;
      const projectId = process.env.PROJECT_ID;
      const userId = process.env.USER_ID;

      // Check if required environment variables are set
      if (!backendUrl || !projectId || !userId) {
        await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
        return;
      }

      // Calculate cost
      const inputTokens = response.usage.inputTokens;
      const outputTokens = response.usage.outputTokens;
      const cost = this.calculateCost(inputTokens, outputTokens);

      // Prepare the data for your backend API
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

      // Make API call to your backend
      const apiResponse = await fetch(`${backendUrl}/api/ecs/llm-response`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(llmResponseData),
      });

      if (!apiResponse.ok) {
        throw new Error(`Backend API error: ${apiResponse.status} ${apiResponse.statusText}`);
      }

      const result = await apiResponse.json() as { success: boolean; aiGenerationId: string; message: string };
      console.log(`✅ AI response logged to backend. AI Generation ID: ${result.aiGenerationId}`);

    } catch (error) {
      // Fallback to local file logging silently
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
        contextFiles: contextFiles.map((file) => ({
          path: file.path,
          type: file.type,
        })),
      };

      const logFilePath = path.join(process.cwd(), "ai-responses.json");
      let existingLogs = [];

      if (existsSync(logFilePath)) {
        try {
          const existingContent = await readFile(logFilePath, "utf-8");
          existingLogs = JSON.parse(existingContent);
        } catch {
          console.warn(
            "Could not read existing ai-responses.json, starting fresh"
          );
        }
      }

      existingLogs.push(logEntry);
      await writeFile(
        logFilePath,
        JSON.stringify(existingLogs, null, 2),
        "utf-8"
      );
    } catch (error) {
      console.warn("Failed to log AI response to file:", error);
    }
  }

  private calculateCost(inputTokens: number, outputTokens: number): number {
    // Pricing: $3 per million input tokens and $15 per million output tokens
    const inputRate = 3; // $3 per million input tokens
    const outputRate = 15; // $15 per million output tokens

    const inputCost = (inputTokens / 1000000) * inputRate;
    const outputCost = (outputTokens / 1000000) * outputRate;

    return inputCost + outputCost;
  }

  private determineResponseType(response: AIResponse): string {
    // Determine the response type based on the response content
    if (response.toolCalls && response.toolCalls.length > 0) {
      return "TOOL_CALL";
    }

    return "COMPLETION";
  }

  private async logConversationStats(state: {
    toolCallCount: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    startTime: number;
  }): Promise<void> {
    const duration = Date.now() - state.startTime;
    console.log(`📊 Conversation Stats:`);
    console.log(`   - Tool calls: ${state.toolCallCount}`);
    console.log(`   - Input tokens: ${state.totalInputTokens}`);
    console.log(`   - Output tokens: ${state.totalOutputTokens}`);
    console.log(`   - Duration: ${duration}ms`);
  }

  async generateResponse(
    userMessage: string,
    contextFiles: ContextFile[] = []
  ): Promise<{ content: string; usage: TokenUsage }> {
    try {
      // Load agent prompt and tools if not already loaded
      this.loadAgentPromptAndTools();

      // Build system prompt with context
      const systemPrompt = this.buildSystemPrompt(contextFiles);

      const tools = this.toolsConfig as any;

      // Initialize conversation state
      const conversationState = {
        messages: [
          {
            role: "user" as const,
            content: userMessage,
          },
        ],
        totalInputTokens: 0,
        totalOutputTokens: 0,
        toolCallCount: 0,
        startTime: Date.now(),
        retryCount: 0,
        isInitialCall: true,
      };

      // Start the conversation loop with single response optimization
      const finalResponse = await this.optimizeForSingleResponse(
        conversationState,
        systemPrompt,
        tools
      );

      // Log conversation statistics
      await this.logConversationStats(conversationState);

      return {
        content: finalResponse.content,
        usage: {
          inputTokens: conversationState.totalInputTokens,
          outputTokens: conversationState.totalOutputTokens,
          totalTokens:
            conversationState.totalInputTokens +
            conversationState.totalOutputTokens,
        },
      };
    } catch (error) {
      console.error("AI Service Error:", error);
      throw ErrorUtils.handleAPIError(error, "AI");
    }
  }

  private getMaxTokensForModel(): number {
    // Model-specific token limits
    const modelLimits: { [key: string]: number } = {
      // Claude 3 models
      "claude-3-haiku-20240307": 4096,
      "claude-3-sonnet-20240229": 4096,
      "claude-3-opus-20240229": 4096,

      // Claude 3.5 models
      "claude-3-5-sonnet-20241022": 8192,
      "claude-3-5-haiku-20241022": 8192,
      "claude-3-5-opus-20241022": 8192,

      // Claude 4 models
      "claude-sonnet-4-20250514": 20000,

      // Qwen2.5 models
      "qwen2.5-coder:14b": 32768,

      // Legacy models
      "claude-2.1": 4096,
      "claude-2.0": 4096,
      "claude-instant-1.2": 4096,
      "claude-instant-1.1": 4096,
    };

    return modelLimits[this.provider['model']] || 4096;
  }

  private async optimizeForSingleResponse(
    state: any,
    systemPrompt: string,
    tools: any[]
  ): Promise<{ content: string }> {
    // Add instruction to make all tool calls in single response
    const enhancedSystemPrompt =
      systemPrompt +
      `

## CRITICAL EFFICIENCY INSTRUCTION:
Make ALL necessary tool calls in a single response. Do not make one tool call at a time. Instead, analyze what needs to be done and make all required tool calls together. This includes:
- Reading multiple files at once
- Creating multiple components in one response
- Updating multiple files simultaneously
- Combining file operations with dependency management

Example: If you need to create a component, update styles, and add dependencies, make ALL these tool calls in one response.`;

    return await this.handleConversationLoop(
      state,
      enhancedSystemPrompt,
      tools
    );
  }

  private async handleConversationLoop(
    state: {
      messages: any[];
      totalInputTokens: number;
      totalOutputTokens: number;
      toolCallCount: number;
      startTime: number;
      retryCount: number;
      isInitialCall: boolean;
    },
    systemPrompt: string,
    tools: any[]
  ): Promise<{ content: string }> {
    try {
      if (state.isInitialCall) {
        state.isInitialCall = false;
        console.log("🔧 Making initial API call with system prompt");
      } else {
        console.log(
          "🔧 Making API call with system prompt (tool result follow-up)"
        );
      }

      // Demo mode toggle
      const isDemoMode = process.env.DEMO_AI === 'true';

      let response: AIResponse;
      if (isDemoMode) {
        // Return mock response to reduce token usage
        response = this.generateMockResponse(state);
        console.log("🎭 Using mock response (DEMO_AI mode enabled)");
      } else {
        // Make actual API call using the provider
        const userMessage = state.messages[state.messages.length - 1].content;
        response = await this.provider.generateResponse(
          userMessage,
          [],
          systemPrompt,
          tools
        );
        console.log("🤖 Using real AI response");
      }

      // Update token usage
      state.totalInputTokens += response.usage.inputTokens;
      state.totalOutputTokens += response.usage.outputTokens;

      // Log the response
      await this.logResponse(response, "Conversation step", [], true);

      // Check if there are tool calls
      if (response.toolCalls && response.toolCalls.length > 0) {
        console.log(`🔧 Found ${response.toolCalls.length} tool call(s)!`);
        state.toolCallCount++;

        // Execute tool calls in batches for optimization
        const toolResults = await this.batchToolCalls(response.toolCalls);

        // Add assistant message with tool calls
        state.messages.push({
          role: "assistant",
          content: response.content,
        });

        // Add tool results to conversation
        state.messages.push({
          role: "user",
          content: toolResults.map(({ toolCallId, content }) => ({
            type: "tool_result",
            tool_use_id: toolCallId,
            content: content,
          })),
        });

        // Continue the conversation loop
        return await this.handleConversationLoop(state, systemPrompt, tools);
      } else {
        // No tool calls, return the final response
        console.log("📝 No more tool calls, returning final response");
        return {
          content: response.content,
        };
      }
    } catch (error: any) {
      console.error("Error in conversation loop:", error);

      // Check if it's a rate limit error
      const isRateLimitError =
        error.message && error.message.includes("rate_limit_error");

      if (isRateLimitError && state.retryCount < this.RATE_LIMIT_RETRIES) {
        const delay = this.BASE_DELAY * Math.pow(2, state.retryCount);
        console.log(
          `🔄 Rate limit hit. Waiting ${delay}ms before retry... (${state.retryCount + 1}/${this.RATE_LIMIT_RETRIES})`
        );
        state.retryCount++;
        await new Promise((resolve) => {
          const start = Date.now();
          while (Date.now() - start < delay) {
            // Busy wait
          }
          resolve(undefined);
        });
        return await this.handleConversationLoop(state, systemPrompt, tools);
      }

      // Regular retry logic for other errors
      if (state.retryCount < this.MAX_RETRIES) {
        console.log(
          `🔄 Retrying immediately... (${state.retryCount + 1}/${this.MAX_RETRIES})`
        );
        state.retryCount++;
        return await this.handleConversationLoop(state, systemPrompt, tools);
      }

      return {
        content: `An error occurred during the conversation: ${error}`,
      };
    }
  }

  private async batchToolCalls(toolCalls: ToolCall[]): Promise<ToolResult[]> {
    const batches: ToolCall[][] = [];

    // Group tool calls into batches
    for (let i = 0; i < toolCalls.length; i += this.BATCH_SIZE) {
      batches.push(toolCalls.slice(i, i + this.BATCH_SIZE));
    }

    const allResults: ToolResult[] = [];

    // Process each batch
    for (const batch of batches) {
      console.log(`🔧 Processing batch of ${batch.length} tool calls...`);

      // Execute all tool calls in the batch in parallel
      const batchResults = await Promise.all(
        batch.map(async (toolCall: ToolCall) => {
          const result = await this.provider.executeToolCall(toolCall);
          return result;
        })
      );

      allResults.push(...batchResults);
    }

    return allResults;
  }

  private generateMockResponse(state: any): AIResponse {
    if (state.toolCallCount === 0) {
      // First response - return search tool call
      return {
        content: "I'll search for \"sarah\" in the codebase and update it to \"moganesan\" in the hero section.",
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
        },
        toolCalls: [
          {
            id: "toolu_017fs47vMx2Tgy36qBuwJhma",
            name: "pretty-search-files",
            input: {
              query: "sarah",
              case_sensitive: false
            }
          }
        ]
      };
    } else if (state.toolCallCount === 1) {
      // Second response - return line replace tool call
      return {
        content: "",
        usage: {
          inputTokens: 80,
          outputTokens: 40,
          totalTokens: 120,
        },
        toolCalls: [
          {
            id: "toolu_01346jesAHTqJWcvdTcmxfNL",
            name: "pretty-line-replace",
            input: {
              search: "            Hi, I'm <span className=\"gradient-text\">Sarah</span>",
              replace: "            Hi, I'm <span className=\"gradient-text\">Moganesan</span>",
              file_path: "src/components/Hero.tsx"
            }
          }
        ]
      };
    } else {
      // Final response - no more tool calls
      return {
        content: "Done! I've updated the hero section name from \"Sarah\" to \"Moganesan\" in the Hero component.",
        usage: {
          inputTokens: 60,
          outputTokens: 30,
          totalTokens: 90,
        },
        toolCalls: []
      };
    }
  }

  private loadAgentPromptAndTools(): void {
    if (this.agentPrompt && this.toolsConfig) {
      return; // Already loaded
    }

    // Hardcode the cleaned-up agent prompt
    this.agentPrompt = SystemPrompt;

    // Directly embed the tools configuration
    this.toolsConfig = tools;
  }

  private buildSystemPrompt(contextFiles: ContextFile[]): string {
    if (!this.agentPrompt) {
      this.loadAgentPromptAndTools();
    }
    let prompt = this.agentPrompt as string;

    // Add explicit instruction to start building immediately
    prompt += `\n\n## CRITICAL INSTRUCTION:\nWhen a user provides a clear request to build something (like "Create a portfolio website"), you should IMMEDIATELY start building it. Do not ask for clarification unless the request is truly unclear. If the user describes what they want to build, start implementing it right away using the available tools.`;

    // Add project context if available
    if (contextFiles.length > 0) {
      prompt += `\n\n## PROJECT CONTEXT:\n`;
      contextFiles.forEach((file) => {
        prompt += `\n### ${file.path}\n\`\`\`\n${file.content}\n\`\`\`\n`;
      });
    }

    return prompt;
  }
}
