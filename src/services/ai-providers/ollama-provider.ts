import { Ollama } from "@langchain/ollama";
import { BaseAIProvider, AIResponse, ToolCall, ToolResult } from "./base.js";
import { ContextFile } from "../../types/index.js";
import { ToolsService } from "../tools.js";

export class OllamaProvider extends BaseAIProvider {
  private llm: Ollama;
  private toolsService: ToolsService;

  constructor(model: string, maxTokens: number, ollamaUrl: string = "http://localhost:11434") {
    super(model, maxTokens);
    
    this.llm = new Ollama({
      baseUrl: ollamaUrl,
      model: model,
      temperature: 0.7,
    });
    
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
      
      // For Ollama, we need to format the tools as part of the system prompt
      // since Ollama doesn't have native tool calling support like Anthropic
      const toolsPrompt = this.formatToolsForOllama(tools || []);
      const finalSystemPrompt = `${fullSystemPrompt}\n\n${toolsPrompt}`;

      console.log("🤖 Using Ollama (Qwen2.5 Coder) for AI processing");

      const response = await this.llm.invoke([
        {
          role: "system",
          content: finalSystemPrompt,
        },
        {
          role: "user", 
          content: userMessage,
        },
      ]);

      // Parse the response for tool calls
      const { content, toolCalls } = this.parseOllamaResponse(response);

      return {
        content,
        usage: {
          inputTokens: this.estimateTokens(finalSystemPrompt + userMessage),
          outputTokens: this.estimateTokens(content),
          totalTokens: this.estimateTokens(finalSystemPrompt + userMessage + content),
        },
        toolCalls,
      };
    } catch (error) {
      console.error("Ollama Provider Error:", error);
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

  private formatToolsForOllama(tools: any[]): string {
    if (tools.length === 0) return "";

    let toolsPrompt = "\n## AVAILABLE TOOLS:\n";
    toolsPrompt += "You can use these tools by calling them in this format:\n";
    toolsPrompt += "```json\n";
    toolsPrompt += "{\n";
    toolsPrompt += '  "name": "tool_name",\n';
    toolsPrompt += '  "input": { "param": "value" }\n';
    toolsPrompt += "}\n";
    toolsPrompt += "```\n\n";

    tools.forEach((tool) => {
      toolsPrompt += `### ${tool.name}\n`;
      toolsPrompt += `${tool.description}\n`;
      toolsPrompt += `Parameters: ${JSON.stringify(tool.input_schema.properties, null, 2)}\n\n`;
    });

    toolsPrompt += "## IMPORTANT:\n";
    toolsPrompt += "- Always use real file paths, never placeholders\n";
    toolsPrompt += "- Search for content before making changes\n";
    toolsPrompt += "- Use the tools intelligently based on the task\n\n";

    return toolsPrompt;
  }

  private parseOllamaResponse(response: any): { content: string; toolCalls: ToolCall[] } {
    const toolCalls: ToolCall[] = [];
    let content = response;

    // First, try to extract JSON from markdown code blocks
    const markdownJsonRegex = /```json\s*([\s\S]*?)\s*```/g;
    let markdownMatch;

    while ((markdownMatch = markdownJsonRegex.exec(response)) !== null) {
      try {
        const toolCallStr = markdownMatch[1].trim();
        const toolCall = JSON.parse(toolCallStr);
        
        // Validate that it's a proper tool call
        if (toolCall.name && toolCall.input) {
          toolCalls.push({
            id: `tool_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            name: toolCall.name,
            input: toolCall.input,
          });

          // Remove the tool call from the content
          content = content.replace(markdownMatch[0], "");
        }
      } catch (error: any) {
        console.warn("Failed to parse markdown JSON tool call:", markdownMatch[1]);
      }
    }

    // If no tool calls found in markdown, try direct JSON
    if (toolCalls.length === 0) {
      const jsonRegex = /\{[\s\S]*?"name"[\s\S]*?"input"[\s\S]*?\}/g;
      let match;

      while ((match = jsonRegex.exec(response)) !== null) {
        try {
          const toolCall = JSON.parse(match[0]);
          
          if (toolCall.name && toolCall.input) {
            toolCalls.push({
              id: `tool_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              name: toolCall.name,
              input: toolCall.input,
            });

            content = content.replace(match[0], "");
          }
        } catch (error: any) {
          console.warn("Failed to parse tool call:", match[0]);
        }
      }
    }

    return { content: content.trim(), toolCalls };
  }



  private estimateTokens(text: string): number {
    // Rough estimation: 1 token ≈ 4 characters for most models
    return Math.ceil(text.length / 4);
  }
}
