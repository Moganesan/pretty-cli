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
  private sessionEvents: any[] = []; // Store events for current session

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

  private async runAgent(
    userMessage: string,
    systemPrompt: string,
    toolsService: ToolsService,
    onToken?: (token: string) => void
  ): Promise<{ content: string }> {
    // Clear previous session events
    this.sessionEvents = [];
    
    const langchainTools = buildLangChainTools(toolsService);
    const prompt = ChatPromptTemplate.fromMessages([
      ["system", "{system_prompt}"],
      new MessagesPlaceholder("chat_history"),
      ["human", "{input}"],
      new MessagesPlaceholder("agent_scratchpad"),
    ]);
    const agent = await createToolCallingAgent({ llm: this.provider as any, tools: langchainTools as any, prompt });
    const executor = new AgentExecutor({ 
      agent, 
      tools: langchainTools as any,
      maxIterations: 15, // Allow up to 15 iterations to complete the task
      earlyStoppingMethod: "force", // Force continue - don't let agent decide to stop early
      returnIntermediateSteps: true, // Track all intermediate steps for debugging
      verbose: false // Keep verbose off to avoid tool call parsing issues
    });

    if (onToken && (executor as any).streamEvents) {
      try {
        let finalText = '';
        let finalOutput = '';
        let executionComplete = false;
        let toolCallCount = 0;
        const stream = await (executor as any).streamEvents({ input: userMessage, system_prompt: systemPrompt, chat_history: [] }, { version: 'v1' });
        
        for await (const event of stream) {
          const name = event.event || '';
          
          // Capture ALL events for langchain-events.json debugging
          this.sessionEvents.push({
            timestamp: new Date().toISOString(),
            event: name,
            data: event.data,
            name: event.name
          });
          
           // DEBUG: Only log meaningful events (not internal chain noise)
           const meaningfulEvents = [
             'on_llm_start', 'on_llm_end',
             'on_tool_start', 'on_tool_end', 
             'on_agent_finish', 'on_agent_action'
           ];
           
           if (meaningfulEvents.includes(name)) {
             onToken(`\n🔍 DEBUG: Event '${name}' | Tools so far: ${toolCallCount}\n`);
           }
          
          // Track LLM streaming output - handle multiple provider formats
          if (name === 'on_llm_stream' || name === 'on_chat_model_stream') {
            let t = '';
            
            // Handle Anthropic Claude format
            if (event.data?.chunk?.content?.[0]?.text) {
              t = event.data.chunk.content[0].text;
            }
            // Handle Ollama format
            else if (event.data?.chunk?.text) {
              t = event.data.chunk.text;
            }
            // Handle direct content format
            else if (event.data?.chunk?.content) {
              t = typeof event.data.chunk.content === 'string' 
                ? event.data.chunk.content 
                : event.data.chunk.content.toString();
            }
            // Handle any other text fields
            else if (typeof event.data?.chunk === 'string') {
              t = event.data.chunk;
            }
            
            if (t) { 
              finalText += t; 
              onToken(t); 
            }
          }
          
          // Track tool calls
          if (name === 'on_tool_start') {
            toolCallCount++;
            const toolName = event.name || event.data?.name || 'tool';
            const input = event.data?.input ? JSON.stringify(event.data.input) : '';
            const msg = `\n\n[using ${toolName}] ${input}\n`;
            onToken(msg);
            onToken(`🔍 DEBUG: Event 'on_tool_start' | Tools so far: ${toolCallCount}`);
          }
          
          if (name === 'on_tool_end') {
            const out = event.data?.output ? String(event.data.output) : '';
            const msg = `\n[tool result]\n${out}\n\n`;
            onToken(msg);
            
            // Check for tool call failures and don't count them toward completion
            if (out.includes('Malformed args') || 
                out.includes('Error:') ||
                out.includes('Failed:') ||
                out.includes('Invalid tool call')) {
              onToken(`🔍 DEBUG: Tool call failed - not counting toward completion\n`);
              toolCallCount = Math.max(0, toolCallCount - 1);
            }
            onToken(`🔍 DEBUG: Event 'on_tool_end' | Tools so far: ${toolCallCount}`);
          }
          
          // Capture final execution results - but be more conservative
          if (name === 'on_agent_finish') {
            onToken(`\n🔍 DEBUG: on_agent_finish triggered with ${toolCallCount} tool calls\n`);
            // Only mark as complete if the output indicates actual completion
            // Don't just count tool calls - check if agent says it's done
            const output = event.data?.output || '';
            const outputLower = output.toLowerCase();
            const indicatesCompletion = outputLower.includes('successfully') || 
                                       outputLower.includes('completed') || 
                                       outputLower.includes('done') ||
                                       outputLower.includes('added') ||
                                       outputLower.includes('updated');
            const stillPlanning = outputLower.includes('let me') || 
                                 outputLower.includes("i'll") || 
                                 outputLower.includes('will proceed') ||
                                 outputLower.includes('make these changes');
            
            // With earlyStoppingMethod: "force", be very conservative about completion
            // Only accept completion if we have strong success indicators AND sufficient tool calls
            if (indicatesCompletion && !stillPlanning && toolCallCount >= 2) {
              executionComplete = true;
              finalOutput = typeof output === 'string' ? output : String(output);
              onToken(`\n🔍 DEBUG: Accepting completion - agent indicates task is done with ${toolCallCount} tool calls\n`);
            } else {
              onToken(`\n🔍 DEBUG: Ignoring premature on_agent_finish - agent still planning (${stillPlanning}), no success indication (${!indicatesCompletion}), or insufficient tool calls (${toolCallCount})\n`);
            }
          }
          
          // Also check for chain end as backup - but only accept real completion
          if (name === 'on_chain_end' && event.data?.outputs && !executionComplete) {
            onToken(`\n🔍 DEBUG: on_chain_end triggered with ${toolCallCount} tool calls\n`);
            const outputs = event.data.outputs;
            if (outputs.output) {
              const output = typeof outputs.output === 'string' ? outputs.output : String(outputs.output);
              const outputLower = output.toLowerCase();
              const indicatesCompletion = outputLower.includes('successfully') || 
                                         outputLower.includes('completed') || 
                                         outputLower.includes('done') ||
                                         outputLower.includes('added') ||
                                         outputLower.includes('updated');
              const stillPlanning = outputLower.includes('let me') || 
                                   outputLower.includes("i'll") || 
                                   outputLower.includes('will proceed') ||
                                   outputLower.includes('make these changes');
              
              // With earlyStoppingMethod: "force", require strong completion indicators
              if (indicatesCompletion && !stillPlanning && toolCallCount >= 2) {
                finalOutput = output;
                executionComplete = true;
                onToken(`\n🔍 DEBUG: Accepting completion from chain end - task appears done with ${toolCallCount} tool calls\n`);
              } else {
                onToken(`\n🔍 DEBUG: Ignoring chain end - agent still working (${stillPlanning}), no success indication (${!indicatesCompletion}), or insufficient tool calls (${toolCallCount})\n`);
              }
            }
          }
        }
        
        // Log execution stats
        if (toolCallCount > 0) {
          onToken(`\n📊 Execution completed: ${toolCallCount} tool calls made\n`);
        }
        
        // Ensure we return the complete result
        const result = finalOutput || finalText;
        if (!result.trim()) {
          onToken('\n⚠️ Warning: Empty response received - falling back to regular execution\n');
          throw new Error('Empty streaming result - falling back');
        }
        
        // Save events to langchain-events.json for debugging
        const sessionId = `session_${Date.now()}`;
        await this.saveLangchainEvents(sessionId, onToken);
        
        return { content: result };
        
      } catch (error) {
        // Save any captured events from failed streaming attempt
        if (this.sessionEvents.length > 0) {
          const sessionId = `session_${Date.now()}`;
          await this.saveLangchainEvents(sessionId, onToken);
        }
        
        onToken(`\n⚠️ Streaming failed: ${error}\n`);
        throw error;
      }
    }

    // Non-streaming fallback execution
    const result: any = await executor.invoke({ input: userMessage, system_prompt: systemPrompt, chat_history: [] });
    
    // Extract content properly from different provider response formats
    let content = '';
    
    if (typeof result?.output === 'string') {
      content = result.output;
    } else if (result?.output?.content) {
      // Handle Anthropic Claude response format
      if (Array.isArray(result.output.content) && result.output.content[0]?.text) {
        content = result.output.content[0].text;
      } else if (typeof result.output.content === 'string') {
        content = result.output.content;
      }
    } else if (result?.content) {
      // Handle direct content field
      if (Array.isArray(result.content) && result.content[0]?.text) {
        content = result.content[0].text;
      } else if (typeof result.content === 'string') {
        content = result.content;
      }
    } else if (result?.text) {
      // Handle direct text field
      content = result.text;
    } else if (result?.output) {
      // Last resort - try to extract any text from the output object
      const outputStr = JSON.stringify(result.output);
      const textMatch = outputStr.match(/"text":"([^"]+)"/);
      if (textMatch) {
        content = textMatch[1];
      } else {
        content = String(result.output);
      }
    } else {
      content = String(result ?? 'No response received');
    }
    
    if (onToken) {
      onToken(`📁 Fallback execution completed. Content length: ${content.length}\n`);
    }
    
    // For non-streaming execution, at least save a basic event record
    this.sessionEvents.push({
      timestamp: new Date().toISOString(),
      event: 'non_streaming_execution',
      data: { input: userMessage, output: content },
      name: 'fallback_execution'
    });
    
    const sessionId = `session_${Date.now()}`;
    await this.saveLangchainEvents(sessionId, onToken);
    
    return { content };
  }

  private loadAgentPromptAndTools(): void {
    if (this.agentPrompt && this.toolsConfig) return;
    this.agentPrompt = SystemPrompt;
    this.toolsConfig = tools;
  }

  // Save LangChain events to file for debugging
  private async saveLangchainEvents(sessionId: string, onToken?: (token: string) => void): Promise<void> {
    try {
      const eventsFile = path.join(process.cwd(), 'langchain-events.json');
      const eventData = {
        sessionId,
        timestamp: new Date().toISOString(),
        totalEvents: this.sessionEvents.length,
        events: this.sessionEvents
      };
      
      await writeFile(eventsFile, JSON.stringify(eventData, null, 2));
      
      if (onToken) {
        onToken(`📁 Complete LangChain event log saved to langchain-events.json (${this.sessionEvents.length} events)\n`);
      }
    } catch (error) {
      if (onToken) {
        onToken(`⚠️ Failed to save langchain events: ${error}\n`);
      }
    }
  }

  private buildSystemPrompt(contextFiles: ContextFile[]): string {
    if (!this.agentPrompt) this.loadAgentPromptAndTools();
    let prompt = this.agentPrompt as string;
    
    prompt += `\n\n## CRITICAL INSTRUCTION:\nWhen a user provides a clear request to build something (like "Create a portfolio website"), you should IMMEDIATELY start building it. Do not ask for clarification unless the request is truly unclear. If the user describes what they want to build, start implementing it right away using the available tools.`;
    
    prompt += `\n\n## TASK COMPLETION REQUIREMENTS:\n`;
    prompt += `- You MUST complete the entire task before stopping\n`;
    prompt += `- If you say you will do something (like "I'll update the footer"), you MUST actually do it\n`;
    prompt += `- Use ALL necessary tools to complete the requested changes\n`;
    prompt += `- Do not stop after just planning or describing - execute the actual changes\n`;
    prompt += `- If you need to read files, update files, create files, etc. - do ALL of these steps\n`;
    prompt += `- Always provide a final confirmation that shows what was actually changed\n`;
    
    prompt += `\n\n## TOOL USAGE:\nUse the provided tools directly when needed to make changes. No special output format is required. You have up to 15 iterations to complete complex tasks.`;
    
    if (contextFiles.length > 0) {
      prompt += `\n\n## PROJECT CONTEXT:\n`;
      contextFiles.forEach((file) => {
        prompt += `\n### ${file.path}\n\`\`\`\n${file.content}\n\`\`\`\n`;
      });
    }
    return prompt;
  }
}
