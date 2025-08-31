import { ContextFile } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import Anthropic from "@anthropic-ai/sdk";
import { SystemPrompt } from "./prompts/prompts.js";
import { ToolsService } from "./tools.js";
import { writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "path";
import { tools } from "./prompts/tools.js";
import fetch from "node-fetch";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export class AIService {
  private apiKey: string;
  private model: string;
  private maxTokens: number;
  private agentPrompt: string | null = null;
  private toolsConfig: any[] | null = null;
  private toolsService: ToolsService;

  // Configuration for conversation loop
  private readonly MAX_TOOL_CALLS = 20;
  private readonly MAX_EXECUTION_TIME = 300000; // 5 minutes
  private readonly MAX_RETRIES = 3;
  private readonly RATE_LIMIT_RETRIES = 5;
  private readonly BASE_DELAY = 1000; // 1 second base delay
  private readonly BATCH_SIZE = 3; // Number of tool calls to batch together

  private anthropic: Anthropic;

  constructor(apiKey: string, model: string, maxTokens: number) {
    this.apiKey = apiKey;
    this.model = model;
    this.maxTokens = maxTokens;
    this.anthropic = new Anthropic({ apiKey: this.apiKey });
    this.toolsService = new ToolsService(process.cwd());
  }

  private async logResponse(
    response: any,
    userMessage: string,
    contextFiles: ContextFile[] = [],
    systemPromptSent: boolean = false
  ): Promise<void> {
    try {
      // Get environment variables
      const backendUrl = process.env.BACKEND_URL;
      const projectId = process.env.PROJECT_ID;
      const userId = process.env.USER_ID;

      // Check if required environment variables are set
      if (!backendUrl || !projectId || !userId) {
        console.warn("Missing required environment variables for backend logging. Falling back to local file logging.");
        await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
        return;
      }

      // Calculate cost (you can adjust this based on your pricing model)
      const inputTokens = response.usage?.input_tokens || 0;
      const outputTokens = response.usage?.output_tokens || 0;
      const cost = this.calculateCost(inputTokens, outputTokens);

      // Prepare the data for your backend API
      const llmResponseData = {
        projectId,
        userId,
        response: response.content,
        stopReason: response.stop_reason,
        model: this.model,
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
      console.warn("Failed to log AI response to backend:", error);
      console.warn("Falling back to local file logging...");

      // Fallback to local file logging
      await this.logResponseToFile(response, userMessage, contextFiles, systemPromptSent);
    }
  }

  private async logResponseToFile(
    response: any,
    userMessage: string,
    contextFiles: ContextFile[] = [],
    systemPromptSent: boolean = false
  ): Promise<void> {
    try {
      const logEntry = {
        timestamp: new Date().toISOString(),
        userMessage,
        model: this.model,
        systemPromptSent,
        response: {
          id: response.id,
          content: response.content,
          usage: response.usage,
          role: response.role,
          stop_reason: response.stop_reason,
          stop_sequence: response.stop_sequence,
          type: response.type,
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

  private determineResponseType(response: any): string {
    // Determine the response type based on the response content
    if (response.content && Array.isArray(response.content)) {
      const hasToolCalls = response.content.some((block: any) => block.type === "tool_use");
      if (hasToolCalls) {
        return "TOOL_CALL";
      }
    }

    if (response.stop_reason === "end_turn") {
      return "COMPLETION";
    }

    return "GENERATION";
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

      // Validate user input
      const validationResult = this.validateUserInput(userMessage);
      if (!validationResult.isValid) {
        return {
          content: `Request is unclear or too vague. ${validationResult.reason}\n\nSuggestions: ${validationResult.suggestions?.join(", ")}.\n\n${this.getHelpfulExamples()}\n\nPlease try again with more specific details.`,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        };
      }

      // Build system prompt with context
      const systemPrompt = this.buildSystemPrompt(contextFiles);

      console.log("System Prompt", systemPrompt);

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
        maxToolCalls: this.MAX_TOOL_CALLS,
        startTime: Date.now(),
        maxExecutionTime: this.MAX_EXECUTION_TIME,
        retryCount: 0,
        isInitialCall: true, // Initialize as true for the first call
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
    // Model-specific token limits (actual maximum supported tokens)
    const modelLimits: { [key: string]: number } = {
      // Claude 3 models
      "claude-3-haiku-20240307": 4096,
      "claude-3-sonnet-20240229": 4096,
      "claude-3-opus-20240229": 4096,

      // Claude 3.5 models
      "claude-3-5-sonnet-20241022": 8192,
      "claude-3-5-haiku-20241022": 8192,
      "claude-3-5-opus-20241022": 8192,

      // Claude 4 models (higher limits)
      "claude-sonnet-4-20250514": 20000,

      // Legacy models
      "claude-2.1": 4096,
      "claude-2.0": 4096,
      "claude-instant-1.2": 4096,
      "claude-instant-1.1": 4096,
    };

    // Get the limit for the current model, default to 4096 for safety
    return modelLimits[this.model] || 4096;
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

  private async optimizeConversationFlow(
    state: any,
    systemPrompt: string,
    tools: any[]
  ): Promise<{ content: string }> {
    // Check if we can batch multiple operations
    const pendingOperations = this.detectPendingOperations(state.messages);

    if (pendingOperations.length > 1) {
      console.log(
        `🚀 Batching ${pendingOperations.length} operations for efficiency`
      );
      return await this.executeBatchedOperations(
        pendingOperations,
        state,
        systemPrompt,
        tools
      );
    }

    // Fall back to normal conversation loop
    return await this.handleConversationLoop(state, systemPrompt, tools);
  }

  private detectPendingOperations(messages: any[]): any[] {
    // Analyze messages to detect operations that can be batched
    const operations: any[] = [];

    // Look for patterns that suggest multiple related operations
    const lastMessage = messages[messages.length - 1];
    if (lastMessage && lastMessage.content) {
      // Detect file operations, component creation, etc.
      // This is a simplified version - you can expand this logic
      if (typeof lastMessage.content === "string") {
        if (
          lastMessage.content.includes("create") &&
          lastMessage.content.includes("component")
        ) {
          operations.push("component_creation");
        }
        if (
          lastMessage.content.includes("update") &&
          lastMessage.content.includes("style")
        ) {
          operations.push("style_updates");
        }
      }
    }

    return operations;
  }

  private async executeBatchedOperations(
    operations: any[],
    state: any,
    systemPrompt: string,
    tools: any[]
  ): Promise<{ content: string }> {
    // Execute batched operations
    console.log(`⚡ Executing batched operations: ${operations.join(", ")}`);

    // For now, fall back to normal conversation
    // You can implement specific batching logic here
    return await this.handleConversationLoop(state, systemPrompt, tools);
  }

  private async batchToolCalls(toolCalls: any[]): Promise<any[]> {
    const batches: any[][] = [];

    // Group tool calls into batches
    for (let i = 0; i < toolCalls.length; i += this.BATCH_SIZE) {
      batches.push(toolCalls.slice(i, i + this.BATCH_SIZE));
    }

    const allResults: any[] = [];

    // Process each batch
    for (const batch of batches) {
      console.log(`🔧 Processing batch of ${batch.length} tool calls...`);

      // Execute all tool calls in the batch in parallel
      const batchResults = await Promise.all(
        batch.map(async (toolUse: any) => {
          const result = await this.executeToolCall(toolUse);
          return {
            toolUseId: toolUse.id,
            result: result,
          };
        })
      );

      allResults.push(...batchResults);

      // Add small delay between batches to prevent rate limiting
      if (batches.length > 1) {
        await this.addRateLimitDelay();
      }
    }

    return allResults;
  }

  private async addRateLimitDelay(): Promise<void> {
    // Add a small delay between API calls to prevent rate limiting
    const delay = 500; // 500ms delay
    await new Promise((resolve) => {
      const start = Date.now();
      while (Date.now() - start < delay) {
        // Busy wait
      }
      resolve(undefined);
    });
  }

  private generateMockResponse(state: any): any {

    if (state.toolCallCount === 0) {
      // First response - return search tool call
      return {
        id: "mock_response_" + Date.now(),
        type: "message",
        role: "assistant",
        content: [
          {
            text: "I'll search for \"sarah\" in the codebase and update it to \"moganesan\" in the hero section.",
            type: "text"
          },
          {
            id: "toolu_017fs47vMx2Tgy36qBuwJhma",
            name: "pretty-search-files",
            type: "tool_use",
            input: {
              query: "sarah",
              case_sensitive: false
            }
          }
        ],
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: {
          input_tokens: 100,
          output_tokens: 50
        }
      };
    } else if (state.toolCallCount === 1) {
      // Second response - return line replace tool call
      return {
        id: "mock_response_" + Date.now(),
        type: "message",
        role: "assistant",
        content: [
          {
            id: "toolu_01346jesAHTqJWcvdTcmxfNL",
            name: "pretty-line-replace",
            type: "tool_use",
            input: {
              search: "            Hi, I'm <span className=\"gradient-text\">Sarah</span>",
              replace: "            Hi, I'm <span className=\"gradient-text\">Moganesan</span>",
              file_path: "src/components/Hero.tsx"
            }
          }
        ],
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: {
          input_tokens: 80,
          output_tokens: 40
        }
      };
    } else {
      // Final response - no more tool calls
      return {
        id: "mock_response_" + Date.now(),
        type: "message",
        role: "assistant",
        content: [
          {
            text: "Done! I've updated the hero section name from \"Sarah\" to \"Moganesan\" in the Hero component.",
            type: "text"
          }
        ],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: {
          input_tokens: 60,
          output_tokens: 30
        }
      };
    }
  }

  private async handleConversationLoop(
    state: {
      messages: any[];
      totalInputTokens: number;
      totalOutputTokens: number;
      toolCallCount: number;
      maxToolCalls: number;
      startTime: number;
      maxExecutionTime: number;
      retryCount: number;
      isInitialCall: boolean;
    },
    systemPrompt: string,
    tools: any[]
  ): Promise<{ content: string }> {
    // Check for timeout
    if (Date.now() - state.startTime > state.maxExecutionTime) {
      console.warn("⚠️ Conversation timeout reached");
      return {
        content:
          "The conversation took too long to complete. Please try a simpler request.",
      };
    }

    // Check for maximum tool calls
    if (state.toolCallCount >= state.maxToolCalls) {
      console.warn("⚠️ Maximum tool calls reached");
      return {
        content: "Too many tool calls were made. Please try a simpler request.",
      };
    }

    try {

      if (state.isInitialCall) {
        state.isInitialCall = false; // Mark that we've made the initial call
        console.log("🔧 Making initial API call with system prompt");
      } else {
        console.log(
          "🔧 Making API call with system prompt (tool result follow-up)"
        );
      }

      // Add delay to prevent rate limiting
      await this.addRateLimitDelay();

      // Check if demo mode is enabled
      const isDemoMode = process.env.DEMO_AI === 'true';

      let response;
      if (isDemoMode) {
        // Return mock response to reduce token usage
        response = this.generateMockResponse(state);
        console.log("🎭 Using mock response (DEMO_AI mode enabled)");
      } else {
        // Prepare API call parameters
        const apiCallParams: any = {
          model: this.model,
          max_tokens: this.getMaxTokensForModel(),
          temperature: 1,
          tools: tools,
          system: systemPrompt,
          messages: state.messages,
        };

        // Make actual API call
        response = await this.anthropic.messages.create(apiCallParams);
        console.log("🤖 Using real AI response");
      }

      // Update token usage
      state.totalInputTokens += response.usage?.input_tokens || 0;
      state.totalOutputTokens += response.usage?.output_tokens || 0;

      // Log the response
      await this.logResponse(response, "Conversation step", [], true); // System prompt is always sent

      // Check if there are tool calls
      const toolUseBlocks = response.content.filter(
        (block: any) => block.type === "tool_use"
      );

      if (toolUseBlocks.length > 0) {
        console.log(`🔧 Found ${toolUseBlocks.length} tool call(s)!`);
        state.toolCallCount++;

        // Execute tool calls in batches for optimization
        const toolResults = await this.batchToolCalls(toolUseBlocks);

        // Add assistant message with tool calls
        state.messages.push({
          role: "assistant",
          content: response.content,
        });

        // Add tool results to conversation
        state.messages.push({
          role: "user",
          content: toolResults.map(({ toolUseId, result }) => ({
            type: "tool_result",
            tool_use_id: toolUseId,
            content: result.content,
          })),
        });

        // Continue the conversation loop
        return await this.handleConversationLoop(state, systemPrompt, tools);
      } else {
        // No tool calls, return the final response
        console.log("📝 No more tool calls, returning final response");
        return {
          content:
            response.content[0]?.type === "text"
              ? response.content[0].text
              : "",
        };
      }
    } catch (error: any) {
      console.error("Error in conversation loop:", error);

      // Check if it's a rate limit error
      const isRateLimitError =
        error.message && error.message.includes("rate_limit_error");

      if (isRateLimitError && state.retryCount < this.RATE_LIMIT_RETRIES) {
        const delay = this.BASE_DELAY * Math.pow(2, state.retryCount); // Exponential backoff
        console.log(
          `🔄 Rate limit hit. Waiting ${delay}ms before retry... (${state.retryCount + 1}/${this.RATE_LIMIT_RETRIES})`
        );
        state.retryCount++;

        // Wait with exponential backoff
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
          `🔄 Retrying... (${state.retryCount + 1}/${this.MAX_RETRIES})`
        );
        state.retryCount++;

        // Wait a bit before retrying (simple delay)
        await new Promise((resolve) => {
          const start = Date.now();
          while (Date.now() - start < 1000 * state.retryCount) {
            // Busy wait
          }
          resolve(undefined);
        });

        return await this.handleConversationLoop(state, systemPrompt, tools);
      }

      return {
        content: `An error occurred during the conversation: ${error}`,
      };
    }
  }

  private async executeToolCall(toolUse: any): Promise<any> {
    const toolName = toolUse.name;
    const toolInput = toolUse.input;
    const toolCallId = toolUse.id;

    console.log(`🔧 Executing tool: ${toolName} with input:`, toolInput);

    try {
      let result;
      switch (toolName) {
        case "pretty-view":
          result = await this.toolsService.readFile({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-write":
          result = await this.toolsService.writeFile({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-search-files":
          result = await this.toolsService.searchFiles({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-line-replace":
          result = await this.toolsService.replaceLines({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-rename":
          result = await this.toolsService.moveFile({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-delete":
          result = await this.toolsService.deleteFile({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-add-dependency":
          result = await this.toolsService.addDependency({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-remove-dependency":
          result = await this.toolsService.removeDependency({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-get-image":
          result = await this.toolsService.getImage({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-check-file":
          result = await this.toolsService.checkFileExists({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-run-command":
          result = await this.toolsService.runCommand({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-list-directory":
          result = await this.toolsService.listFiles({
            ...toolInput,
            toolCallId,
          });
          break;

        case "pretty-check-build":
          result = await this.toolsService.checkBuild({
            ...toolInput,
            toolCallId,
          });
          break;

        default:
          console.log(`⚠️  Unknown tool: ${toolName}`);
          result = {
            content: `Tool ${toolName} not implemented`,
            isError: true,
          };
      }

      // Ensure toolCallId is included in the result
      return {
        ...result,
        toolCallId: toolCallId,
        toolName: toolName,
      };
    } catch (error: any) {
      console.error(`❌ Error executing tool ${toolName}:`, error);
      return {
        toolCallId: toolCallId,
        toolName: toolName,
        content: `Error executing ${toolName}: ${error.message}`,
        isError: true,
      };
    }
  }

  private getHelpfulExamples(): string {
    return `
Here are some good examples of specific requests:

✅ **Good Examples:**
- "Create a portfolio website for a freelance graphic designer with soft pastel colors"
- "Build an ecommerce website for a coffee shop with online ordering"
- "Design a landing page for a SaaS startup with dark theme"
- "Make a restaurant website with menu, reservations, and contact form"
- "Create a blog website for a travel photographer with image galleries"

❌ **Too Vague:**
- "create a website"
- "build something"
- "make an app"
- "design a site"

Please provide specific details about:
- Type of website (portfolio, ecommerce, blog, landing page, etc.)
- Target audience or business type
- Key features you need
- Design preferences (colors, style, theme)
- Purpose and goals
`;
  }

  private validateUserInput(userMessage: string): {
    isValid: boolean;
    reason?: string;
    suggestions?: string[];
  } {
    // Check for extremely vague requests
    const vaguePatterns = [
      /^create\s+(a\s+)?(website|app|site)$/i,
      /^build\s+(a\s+)?(website|app|site)$/i,
      /^make\s+(a\s+)?(website|app|site)$/i,
      /^design\s+(a\s+)?(website|app|site)$/i,
      /^develop\s+(a\s+)?(website|app|site)$/i,
    ];

    // Check for random or unclear requests
    const randomPatterns = [
      /^(just\s+)?(create|build|make|design|develop)\s+(something|anything)$/i,
      /^(i\s+want\s+)?(a\s+)?(website|app|site)$/i,
      /^(can\s+you\s+)?(create|build|make|design|develop)\s+(a\s+)?(website|app|site)\s*$/i,
    ];

    // Check for requests without specific context
    const hasSpecificContext =
      userMessage.includes("portfolio") ||
      userMessage.includes("ecommerce") ||
      userMessage.includes("blog") ||
      userMessage.includes("landing") ||
      userMessage.includes("dashboard") ||
      userMessage.includes("admin") ||
      userMessage.includes("restaurant") ||
      userMessage.includes("business") ||
      userMessage.includes("personal") ||
      userMessage.includes("company") ||
      userMessage.includes("startup") ||
      userMessage.includes("agency") ||
      userMessage.includes("store") ||
      userMessage.includes("shop") ||
      userMessage.includes("service") ||
      userMessage.includes("product") ||
      userMessage.includes("brand") ||
      userMessage.includes("theme") ||
      userMessage.includes("color") ||
      userMessage.includes("style") ||
      userMessage.includes("feature") ||
      userMessage.includes("section") ||
      userMessage.includes("page") ||
      userMessage.includes("component");

    // Check for vague patterns
    for (const pattern of vaguePatterns) {
      if (pattern.test(userMessage.trim())) {
        return {
          isValid: false,
          reason:
            "Request is too vague. Please provide more specific details about what type of website you want to create.",
          suggestions: [
            "What type of website? (portfolio, ecommerce, blog, landing page, etc.)",
            "Who is the target audience?",
            "What features do you need?",
            "What's the purpose of the website?",
            "Any specific design preferences or colors?",
          ],
        };
      }
    }

    // Check for random patterns
    for (const pattern of randomPatterns) {
      if (pattern.test(userMessage.trim())) {
        return {
          isValid: false,
          reason:
            "Request is unclear. Please provide more context about what you want to build.",
          suggestions: [
            "What kind of website do you need?",
            "What's the main purpose?",
            "Who will use this website?",
            "What features are important to you?",
            "Any specific industry or theme?",
          ],
        };
      }
    }

    // Check for lack of specific context
    if (!hasSpecificContext && userMessage.length < 50) {
      return {
        isValid: false,
        reason:
          "Request needs more context. Please provide specific details about the website you want to create.",
        suggestions: [
          "What type of business or purpose?",
          "What features do you need?",
          "Any specific design style?",
          "Who is your target audience?",
          "What should the website accomplish?",
        ],
      };
    }

    return { isValid: true };
  }

  private loadAgentPromptAndTools(): void {
    if (this.agentPrompt && this.toolsConfig) {
      return; // Already loaded
    }

    // Hardcode the cleaned-up agent prompt
    this.agentPrompt = SystemPrompt;

    // Directly embed the tools configuration in Anthropic SDK format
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
