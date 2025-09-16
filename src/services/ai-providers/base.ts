import { ContextFile } from "../../types/index.js";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AIResponse {
  content: string;
  usage: TokenUsage;
  toolCalls?: ToolCall[];
}

export interface ToolCall {
  id: string;
  name: string;
  input: any;
}

export interface ToolResult {
  toolCallId: string;
  toolName: string;
  content: string;
  isError?: boolean;
}

export abstract class BaseAIProvider {
  protected model: string;
  protected maxTokens: number;

  constructor(model: string, maxTokens: number) {
    this.model = model;
    this.maxTokens = maxTokens;
  }

  abstract generateResponse(
    userMessage: string,
    contextFiles: ContextFile[],
    systemPrompt: string,
    tools?: any[]
  ): Promise<AIResponse>;

  abstract executeToolCall(toolCall: ToolCall): Promise<ToolResult>;

  protected buildSystemPromptWithContext(
    baseSystemPrompt: string,
    contextFiles: ContextFile[]
  ): string {
    let prompt = baseSystemPrompt;

    // Add project context if available
    if (contextFiles.length > 0) {
      prompt += `\n\n## PROJECT CONTEXT:\n`;
      contextFiles.forEach((file) => {
        prompt += `\n### ${file.path}\n\`\`\`\n${file.content}\n\`\`\`\n`;
      });
    }

    return prompt;
  }

  protected calculateCost(inputTokens: number, outputTokens: number): number {
    // Default cost calculation - can be overridden by providers
    const inputRate = 3; // $3 per million input tokens
    const outputRate = 15; // $15 per million output tokens

    const inputCost = (inputTokens / 1000000) * inputRate;
    const outputCost = (outputTokens / 1000000) * outputRate;

    return inputCost + outputCost;
  }
}
