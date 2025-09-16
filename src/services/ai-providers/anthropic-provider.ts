import Anthropic from "@anthropic-ai/sdk";
import { BaseAIProvider, AIResponse, ToolCall, ToolResult } from "./base.js";
import { ContextFile } from "../../types/index.js";
import { ToolsService } from "../tools.js";

export class AnthropicProvider extends BaseAIProvider {
  private anthropic: Anthropic;
  private toolsService: ToolsService;

  constructor(apiKey: string, model: string, maxTokens: number) {
    super(model, maxTokens);
    this.anthropic = new Anthropic({ apiKey });
    this.toolsService = new ToolsService(process.cwd());
  }

  async generateResponse(
    userMessage: string,
    contextFiles: ContextFile[],
    systemPrompt: string,
    tools?: any[]
  ): Promise<AIResponse> {
    try {
      const fullSystemPrompt = this.buildSystemPromptWithContext(systemPrompt, contextFiles);
      
      console.log("🤖 Using Anthropic Claude for AI processing");

      const response = await this.anthropic.messages.create({
        model: this.model,
        max_tokens: this.maxTokens,
        temperature: 1,
        tools: tools || [],
        system: fullSystemPrompt,
        messages: [
          {
            role: "user",
            content: userMessage,
          },
        ],
      });

      // Extract tool calls from response
      const toolCalls: ToolCall[] = [];
      let content = "";

      if (response.content && Array.isArray(response.content)) {
        response.content.forEach((block: any) => {
          if (block.type === "text") {
            content += block.text;
          } else if (block.type === "tool_use") {
            toolCalls.push({
              id: block.id,
              name: block.name,
              input: block.input,
            });
          }
        });
      }

      return {
        content,
        usage: {
          inputTokens: response.usage?.input_tokens || 0,
          outputTokens: response.usage?.output_tokens || 0,
          totalTokens: (response.usage?.input_tokens || 0) + (response.usage?.output_tokens || 0),
        },
        toolCalls,
      };
    } catch (error) {
      console.error("Anthropic Provider Error:", error);
      throw error;
    }
  }

  async executeToolCall(toolCall: ToolCall): Promise<ToolResult> {
    const toolName = toolCall.name;
    const toolInput = toolCall.input;
    const toolCallId = toolCall.id;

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
}
