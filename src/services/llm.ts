import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";
import { tool } from "@langchain/core/tools";
import { ToolsService } from "./tools.js";
import { tools as prettyToolDefs } from "./prompts/tools.js";
import { z } from "zod";

export type Provider = 'local' | 'remote';

export function createChatModel(opts: {
  provider: Provider;
  model: string;
  apiKey?: string;
  openaiApiBase?: string;
  temperature?: number;
}) {
  const temperature = opts.temperature ?? 0.7;
  if (opts.provider === 'local') {
    return new ChatOpenAI({
      configuration: {
        baseURL: opts.openaiApiBase || "http://192.168.31.101:8080/v1",
        apiKey: "none",
      },
      model: opts.model,
      temperature,
      streaming: true, // Enable streaming for local providers
    });
  }
  return new ChatAnthropic({
    model: opts.model,
    temperature,
    apiKey: opts.apiKey,
  });
}

export function buildLangChainTools(toolsService: ToolsService): any[] {
  const toolMap: Record<string, (input: any) => Promise<string>> = {
    "pretty-view": async (input) => (await toolsService.readFile(input)).content,
    "pretty-write": async (input) => (await toolsService.writeFile(input)).content,
    "pretty-rename": async (input) => (await toolsService.moveFile({ original_file_path: input.original_file_path, new_file_path: input.new_file_path })).content,
    "pretty-search-files": async (input) => (await toolsService.searchFiles(input)).content,
    "pretty-line-replace": async (input) => (await toolsService.replaceLines(input)).content,
    "pretty-delete": async (input) => (await toolsService.deleteFile(input)).content,
    "pretty-delete-directory": async (input) => (await toolsService.deleteDirectory(input)).content,
    "pretty-check-file": async (input) => (await toolsService.checkFileExists(input)).content,
    "pretty-add-dependency": async (input) => (await toolsService.addDependency(input)).content,
    "pretty-remove-dependency": async (input) => (await toolsService.removeDependency(input)).content,
    "pretty-get-image": async (input) => (await toolsService.getImage(input)).content,
    "pretty-run-command": async (input) => (await toolsService.runCommand(input)).content,
    "pretty-list-directory": async (input) => (await toolsService.listFiles(input)).content,
    "pretty-check-build": async (input) => (await toolsService.checkBuild(input)).content,
  };

  // Convert JSON Schema to Zod schema
  const jsonSchemaToZod = (schema: any): z.ZodTypeAny => {
    if (!schema || typeof schema !== 'object') return z.object({});
    if (schema.type !== 'object' || !schema.properties) return z.object({});
    
    const shape: Record<string, z.ZodTypeAny> = {};
    const props = schema.properties || {};
    const required: string[] = Array.isArray(schema.required) ? schema.required : [];
    
    for (const key of Object.keys(props)) {
      const prop = props[key] || {};
      let zodType: z.ZodTypeAny;
      
      if (Array.isArray(prop.enum)) {
        zodType = z.enum(prop.enum as [string, ...string[]]);
      } else {
        switch (prop.type) {
          case 'string':
            zodType = z.string();
            break;
          case 'number':
          case 'integer':
            zodType = z.number();
            break;
          case 'boolean':
            zodType = z.boolean();
            break;
          case 'array':
            zodType = z.array(z.any());
            break;
          case 'object':
            zodType = z.object({});
            break;
          default:
            zodType = z.any();
        }
      }
      
      shape[key] = required.includes(key) ? zodType : zodType.optional();
    }
    
    return z.object(shape);
  };

  const simpleTool = (
    name: string,
    description: string,
    schema: z.ZodTypeAny,
    fn: (input: any) => Promise<string>
  ): any => {
    return tool(fn as any, { name, description, schema: schema as any }) as any;
  };

  const langchainTools = prettyToolDefs.map((def) => {
    const schema = def.input_schema ? jsonSchemaToZod(def.input_schema) : z.object({});
    return simpleTool(def.name, def.description, schema, async (input: any) => {
      const exec = toolMap[def.name];
      if (!exec) return `Tool ${def.name} not implemented`;
      return await exec(input);
    });
  });

  return langchainTools as any[];
}

