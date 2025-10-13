import { ContextFile } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import { SystemPrompt } from "./prompts/prompts.js";
import { tools } from "./prompts/tools.js";
import { createChatModel, Provider, buildLangChainTools } from "./llm.js";
import { StateGraph, START, END, Annotation, MemorySaver } from "@langchain/langgraph";
import { HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { Runnable } from "@langchain/core/runnables";
import { ToolsService } from "./tools.js";
import { writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "path";
import fetch from "node-fetch";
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
    openaiApiBase?: string
  ) {
    this.provider = createChatModel({
      provider: modelProvider,
      model,
      apiKey,
      openaiApiBase,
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
        response: this.extractContentText(response.content),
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
          content: this.extractContentText(response.content),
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

  async generateResponse(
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
      await this.logResponse(response, "Response generation", [], true);

      return { content: response.content, usage: response.usage };
    } catch (error) {
      console.error("AI Service Error:", error);
      throw ErrorUtils.handleAPIError(error, "AI");
    }
  }


  private async runAgent(
    userMessage: string,
    systemPrompt: string,
    toolsService: ToolsService,
    onToken?: ((token: string) => void) | undefined
  ): Promise<{ content: string }> {
    this.sessionEvents = []; // Clear previous session events
    
    const graph = this.buildLangGraph(toolsService);
    const inputs = this.createGraphInputs(systemPrompt, userMessage);
    const config = this.createGraphConfig();

    // Always use streaming
    return await this.executeWithStreaming(graph, inputs, config, onToken);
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

  // Log raw LLM requests/responses including failed tool calls
  private async logRawLLM(logEntry: any): Promise<void> {
    try {
      const logFilePath = path.join(process.cwd(), "raw-llm-logs.json");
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
      await writeFile(logFilePath, JSON.stringify(existingLogs, null, 2));
    } catch (error) {
      console.error('Failed to log raw LLM data:', error);
    }
  }

  // ============ CLEAN REFACTORED METHODS ============

  private buildLangGraph(toolsService: ToolsService) {
    const langchainTools = buildLangChainTools(toolsService);
    const modelWithTools = this.provider.bindTools(langchainTools);

    const GraphAnn = Annotation.Root({
      messages: Annotation<any[]>({ reducer: (a, b) => [...a, ...b], default: () => [] })
    });

    const workflow = new StateGraph(GraphAnn)
      .addNode("agent", this.createAgentNode(modelWithTools))
      .addNode("tools", this.createToolsNode(langchainTools))
      .addEdge(START, "agent")
      .addConditionalEdges("agent", this.routeMessage)
      .addEdge("tools", "agent");

    return workflow.compile({ checkpointer: new MemorySaver() });
  }

  private createAgentNode(modelWithTools: any) {
    return async (state: any) => {
      // Log LLM request
      this.logRawLLM({
        timestamp: new Date().toISOString(),
        type: 'llm_request',
        messages: state.messages,
        model: (this.provider as any).model || 'unknown'
      }).catch(() => {});

      console.log(`🤖 Invoking LLM with streaming...`);
      
      // Prepend system prompt to messages
      const messagesWithSystem = [
        { role: "system", content: SystemPrompt },
        ...state.messages
      ];
      
      // For local providers, use direct streaming without tools binding for real-time output
      const isLocalProvider = (this.provider as any).configuration?.baseURL;
      
      if (isLocalProvider) {
        // For local providers with tools, use non-streaming to avoid interrupting tool calls
        // This ensures tool calls are properly parsed by LangChain
        const response = await modelWithTools.invoke(messagesWithSystem);
        
        // Log LLM response
        this.logRawLLM({
          timestamp: new Date().toISOString(),
          type: 'llm_response',
          response: response,
          tool_calls: response.tool_calls || [],
          invalid_tool_calls: response.invalid_tool_calls || []
        }).catch(() => {});

        return { messages: [response] };
      } else {
        // For remote providers, use the original tool-bound streaming
        const stream = await modelWithTools.stream(messagesWithSystem);
        let finalResponse: any = null;
        let accumulatedContent = '';
        
        // Stream tokens in real-time to user
        for await (const chunk of stream) {
          if (chunk.content) {
            const content = this.extractContentText(chunk.content);
            accumulatedContent += content;
            // Write directly to stdout for real-time streaming
            process.stdout.write(content);
          }
          finalResponse = chunk;
        }
        
        // Add newline after streaming is complete
        process.stdout.write('\n');
        
        if (finalResponse) {
          // Update the final response with accumulated content
          if (accumulatedContent && !finalResponse.content) {
            finalResponse.content = accumulatedContent;
          }
          
          // Handle content for both Anthropic (array) and Ollama (string) formats
          console.log(`🔧 Tool calls: ${finalResponse.tool_calls?.length || 0}`);
          if (finalResponse.tool_calls?.length > 0) {
            finalResponse.tool_calls.forEach((tc: any, i: number) => {
              console.log(`   ${i + 1}. ${tc.name} (${tc.id})`);
            });
          }
          
          // Log LLM response
          this.logRawLLM({
            timestamp: new Date().toISOString(),
            type: 'llm_response',
            response: finalResponse,
            tool_calls: finalResponse.tool_calls || [],
            invalid_tool_calls: finalResponse.invalid_tool_calls || []
          }).catch(() => {});

          return { messages: [finalResponse] };
        } else {
          throw new Error('No response received from LLM');
        }
      }
    };
  }

  private createToolsNode(langchainTools: Runnable[]) {
    return async (state: any) => {
      const lastMessage = state.messages[state.messages.length - 1];
      const toolCalls = lastMessage?.tool_calls || [];
      
      // Log tool calls
      this.logRawLLM({
        timestamp: new Date().toISOString(),
        type: 'tool_calls',
        tool_calls: toolCalls,
        message: lastMessage
      }).catch(() => {});
      
      const results = [];
      for (const toolCall of toolCalls) {
        const result = await this.executeToolCall(toolCall, langchainTools);
        results.push(result);
      }
      
      return { messages: results };
    };
  }

  private async executeToolCall(toolCall: { name: string; args: string; id: string }, langchainTools: Runnable[]) {
    const { name, args, id } = toolCall;
    
    // 🚀 CONSOLE LOG LOCATION 2: Individual tool about to execute
    console.log(`\n⚡ === EXECUTING TOOL: ${name} ===`);
    console.log(`🔸 Tool ID: ${id}`);
    console.log(`🔸 Tool Name: ${name}`);
    console.log(`🔸 Tool Arguments:`);
    console.log(JSON.stringify(args, null, 4));
    
    const tool = langchainTools.find((t: any) => t.name === name);
    
    if (!tool) {
      this.logRawLLM({
        timestamp: new Date().toISOString(),
        type: 'tool_error',
        error: 'Tool not found',
        tool_name: name,
        tool_call_id: id,
        args: args
      }).catch(() => {});
      return new ToolMessage({ tool_call_id: id, content: `Tool ${name} not found` });
    }
    
    try {
      console.log(`🚀 Starting execution of tool: ${name}`);
      const output = await tool.invoke(args);
      this.logRawLLM({
        timestamp: new Date().toISOString(),
        type: 'tool_success',
        tool_name: name,
        tool_call_id: id,
        args: args,
        output: String(output)
      }).catch(() => {});
      return new ToolMessage({ tool_call_id: id, content: String(output) });
    } catch (error) {
      this.logRawLLM({
        timestamp: new Date().toISOString(),
        type: 'tool_execution_error',
        tool_name: name,
        tool_call_id: id,
        args: args,
        error: String(error)
      }).catch(() => {});
      return new ToolMessage({ tool_call_id: id, content: `Error: ${String(error)}` });
    }
  }

  private routeMessage = (state: any) => {
    const lastMessage = state.messages[state.messages.length - 1];
    const toolCalls = lastMessage?.tool_calls || [];
    
    console.log(`\n🔀 === ROUTING DECISION ===`);
    console.log(`📋 Message type: ${lastMessage?.constructor?.name || 'Unknown'}`);
    console.log(`🔧 Tool calls count: ${toolCalls.length}`);
    
    if (toolCalls.length) {
      console.log(`➡️  ROUTING TO: tools node`);
      console.log(`🔧 Tools to execute: ${toolCalls.map((tc: any) => tc.name).join(', ')}`);
      return "tools";
    } else {
      console.log(`➡️  ROUTING TO: END (no more tool calls)`);
      
      // Handle content display for both providers
      const contentPreview = this.extractContentText(lastMessage?.content);
      console.log(`💬 Final message content: ${contentPreview.substring(0, 100)}...`);
      return END;
    }
  };

  private createGraphInputs(systemPrompt: string, userMessage: string) {
    return {
      messages: [
        new SystemMessage(systemPrompt),
        new HumanMessage(userMessage)
      ]
    };
  }

  private createGraphConfig() {
    return {
      streamMode: "values",
      configurable: { thread_id: `thread_${Date.now()}` },
      recursionLimit: 50
    };
  }

  private async executeWithStreaming(graph: any, inputs: any, config: any, onToken?: (token: string) => void) {
    try {
      let finalText = '';
      
      // Use LangGraph streaming pattern from documentation
      console.log(`🌊 Using LangGraph streaming pattern...`);
      
      // Use "updates" stream mode for real-time streaming
      for await (const update of await graph.stream(inputs, {
        streamMode: "updates",
        ...config
      })) {
        // Handle different types of updates
        for (const [nodeName, nodeOutput] of Object.entries(update)) {
          this.sessionEvents.push({
            timestamp: new Date().toISOString(),
            event: "graph_stream_update",
            node: nodeName,
            data: nodeOutput,
            name: "StateGraph"
          });
          
          // Handle agent node output for real-time streaming
          if (nodeName === "agent" && nodeOutput && (nodeOutput as any).messages) {
            const messages = (nodeOutput as any).messages;
            const lastMessage = messages[messages.length - 1];
            
            if (lastMessage?.content) {
              const text = this.extractContentText(lastMessage.content);
              if (text && onToken) {
                onToken(text);
                finalText += text;
              }
            }
          }
          
          // Handle tool calls
          if (nodeName === "tools" && nodeOutput && (nodeOutput as any).messages) {
            const messages = (nodeOutput as any).messages;
            const lastMessage = messages[messages.length - 1];
            
            if (lastMessage?.tool_calls?.length > 0) {
              if (onToken) {
                onToken(`\n🔧 Tool Calls: ${JSON.stringify(lastMessage.tool_calls, null, 2)}\n`);
              }
            }
          }
        }
      }
      
      await this.saveLangchainEvents(`session_${Date.now()}`, onToken);
      return { content: finalText };
      
    } catch (error) {
      if (this.sessionEvents.length > 0) {
        await this.saveLangchainEvents(`session_${Date.now()}`, onToken);
      }
      if (onToken) {
        onToken(`\n⚠️ Graph streaming failed: ${error}\n`);
      }
      throw error;
    }
  }


  // ============ END REFACTORED METHODS ============

  // Helper function to extract content text from different LLM provider formats
  private extractContentText(content: any): string {
    if (typeof content === 'string') {
      return content;
    } else if (Array.isArray(content) && content.length > 0) {
      // Anthropic format: content is an array of objects with text property
      return content.map((c: any) => c.text || c.content || '').join('');
    } else if (content && typeof content === 'object') {
      // Handle various object formats (streaming chunks, responses, etc.)
      if (content.text) return content.text;
      if (content.content) return this.extractContentText(content.content); // Recursive for nested content
      if (content.delta) return content.delta; // Some streaming formats use 'delta'
      if (content.chunk) return this.extractContentText(content.chunk); // Nested chunk handling
      return JSON.stringify(content);
    } else {
      return String(content || '');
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
    
    if (contextFiles.length > 0) {
      prompt += `\n\n## PROJECT CONTEXT:\n`;
      contextFiles.forEach((file) => {
        prompt += `\n### ${file.path}\n\`\`\`\n${file.content}\n\`\`\`\n`;
      });
    }
    return prompt;
  }
}
