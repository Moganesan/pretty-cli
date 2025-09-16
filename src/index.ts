#!/usr/bin/env node

import { Command } from "commander";
import chalk from "chalk";
import prompts from "prompts";
import { AIService } from "./services/ai-new.js";
import { ToolsService } from "./services/tools.js";
import { ResponseParser } from "./services/response-parser.js";
import { ConfigService } from "./config/index.js";
import { ProgressUtils } from "./utils/progress.js";
import { logger } from "./utils/logger.js";
import { TokenUsage } from "./services/ai.js";
import path from "path";

class PrettyCLI {
  private config: ConfigService;
  private ai: AIService | null = null;
  private tools: ToolsService;
  private responseParser: ResponseParser;
  private currentSessionId: string | null = null;

  constructor() {
    const dataDirectory = path.join(process.cwd(), ".pretty-cli");
    this.config = new ConfigService(dataDirectory);
    this.tools = new ToolsService(process.cwd());
    this.responseParser = new ResponseParser(this.tools);

    // Set up logging
    if (this.config.isDebug()) {
      logger.info("Debug mode enabled");
    }
  }

  private async ensureAIServiceInitialized(): Promise<void> {
    if (!this.ai) {
      this.ai = new AIService(
        this.config.getApiKey(),
        this.config.getModel(),
        this.config.getMaxTokens(),
        this.config.getModelProvider(),
        this.config.getOllamaUrl()
      );
    }
  }

  private async ensureConfigInitialized(): Promise<void> {
    await this.config.initializeConfigIfNeeded();
  }

  async init(): Promise<void> {
    logger.info("Initializing Pretty CLI...");

    const program = new Command();

    program
      .name("pretty")
      .description("A CLI code assistant with token optimization")
      .version("1.0.0");

    program
      .command("chat")
      .description("Start an interactive chat session")
      .option("-s, --session <id>", "Resume a specific session")
      .action(async (options) => {
        await this.startChat(options.session);
      });

    program
      .command("run")
      .description("Run a single command")
      .argument("<prompt>", "The prompt to execute")
      .option("-s, --session <id>", "Use a specific session")
      .action(async (prompt, options) => {
        await this.runCommand(prompt, options.session);
      });

    program
      .command("config")
      .description("Configure the CLI")
      .action(async () => {
        await this.configure();
      });

    program
      .command("execute")
      .description("Execute LLM response and perform file operations")
      .argument("<response>", "LLM response with file operations")
      .action(async (response) => {
        await this.executeLLMResponse(response);
      });

    await program.parseAsync();
  }

  private async startChat(sessionId?: string): Promise<void> {
    console.log(chalk.blue("🤖 Pretty CLI - Your AI Code Assistant\n"));

    // Ensure config is initialized (this will create config.json if needed)
    await this.ensureConfigInitialized();

    // Check if API key exists and is valid (only for remote models)
    if (this.config.getModelProvider() === 'remote' && (!this.config.getApiKey() || !this.config.isApiKeyValid())) {
      if (this.config.getApiKey()) {
        console.log(chalk.yellow('⚠️  Invalid API key detected. Clearing it...'));
        await this.config.clearApiKey();
      }
      
      logger.error(
        'No valid API key found. Please run "pretty config" to set up your API key.'
      );
      console.log(
        chalk.red(
          '❌ No valid API key found. Please run "pretty config" to set up your API key.'
        )
      );
      return;
    }

    // Create session ID
    this.currentSessionId = sessionId || `session_${Date.now()}`;
    console.log(chalk.green(`📝 Session: ${this.currentSessionId}`));

    // Interactive chat loop
    while (true) {
      try {
        const response = await prompts({
          type: "text",
          name: "message",
          message: chalk.cyan("You:"),
          initial: "",
        });

        if (!response.message) continue;

        const message = response.message;

        if (
          message.toLowerCase() === "quit" ||
          message.toLowerCase() === "exit"
        ) {
          break;
        }

        if (message.toLowerCase() === "help") {
          this.showHelp();
          continue;
        }

        await this.processMessage(message);
      } catch (error) {
        logger.error(`Chat error: ${error}`);
        console.error(chalk.red("Error:"), error);
      }
    }

    logger.info("Chat session ended");
    console.log(chalk.blue("👋 Goodbye!"));
  }

  private async runCommand(prompt: string, sessionId?: string): Promise<void> {
    // Ensure config is initialized (this will create config.json if needed)
    await this.ensureConfigInitialized();
    
    // Check if API key exists and is valid (only for remote models)
    if (this.config.getModelProvider() === 'remote' && (!this.config.getApiKey() || !this.config.isApiKeyValid())) {
      if (this.config.getApiKey()) {
        console.log(chalk.yellow('⚠️  Invalid API key detected. Clearing it...'));
        await this.config.clearApiKey();
      }
      
      logger.error(
        'No valid API key found. Please run "pretty config" to set up your API key.'
      );
      console.log(
        chalk.red(
          '❌ No valid API key found. Please run "pretty config" to set up your API key.'
        )
      );
      return;
    }

    this.currentSessionId = sessionId || `session_${Date.now()}`;
    logger.info(`Single command session: ${this.currentSessionId}`);
    await this.processMessage(prompt);
  }

  private async processMessage(message: string): Promise<void> {
    logger.info(`Processing message: ${message}`);

    try {
      // Ensure AIService is initialized
      await this.ensureAIServiceInitialized();

      // Get context files with progress
      const contextFiles = await ProgressUtils.withSpinner(
        "Loading context files...",
        async () => this.tools.getContextFiles(this.config.getContextPaths()),
        "Context files loaded"
      );

      logger.info(`Loaded ${contextFiles.length} context files`);

      // Generate AI response with progress
      const { content, usage } = await ProgressUtils.withAIProgress(
        async (updateProgress) => {
          updateProgress(25, "Analyzing request...");
          updateProgress(50, "Processing request...");

          // Generate response
          const result = await this.ai!.generateResponse(message, contextFiles);

          updateProgress(100, "Response generated");
          return result;
        },
        "AI processing"
      );

      logger.info(
        `Token usage: ${usage.inputTokens} input, ${usage.outputTokens} output`
      );

      console.log(chalk.green("\n🤖 Assistant:"));
      console.log(content);
      console.log(
        chalk.gray(
          `\n📊 Tokens: ${usage.inputTokens} input, ${usage.outputTokens} output`
        )
      );
    } catch (error) {
      logger.error(`Error processing message: ${error}`);
      console.error(chalk.red("❌ Error:"), error);
    }
  }

  private async configure(): Promise<void> {
    console.log(chalk.blue("🔧 Pretty CLI Configuration\n"));

    const action = await prompts({
      type: "select",
      name: "action",
      message: "What would you like to configure?",
      choices: [
        { title: "Set API Key", value: "apiKey" },
        { title: "Set Model Provider", value: "modelProvider" },
        { title: "Set Model", value: "model" },
        { title: "Set Max Tokens", value: "maxTokens" },
        { title: "Set Ollama URL", value: "ollamaUrl" },
        { title: "Add Context Path", value: "addContext" },
        { title: "Remove Context Path", value: "removeContext" },
        { title: "Show Current Config", value: "show" },
        { title: "Back", value: "back" },
      ],
    });

    switch (action.action) {
      case "apiKey":
        await this.setApiKey();
        break;
      case "modelProvider":
        await this.setModelProvider();
        break;
      case "model":
        await this.setModel();
        break;
      case "maxTokens":
        await this.setMaxTokens();
        break;
      case "ollamaUrl":
        await this.setOllamaUrl();
        break;
      case "addContext":
        await this.addContextPath();
        break;
      case "removeContext":
        await this.removeContextPath();
        break;
      case "show":
        this.showConfig();
        break;
      case "back":
        return;
    }
  }

  private async setApiKey(): Promise<void> {
    const response = await prompts({
      type: "password",
      name: "apiKey",
      message: "Enter your Anthropic API key:",
    });

    if (response.apiKey) {
      this.config.setApiKey(response.apiKey);
      console.log(chalk.green("✅ API key saved successfully!"));
    }
  }

  private async setModel(): Promise<void> {
    const response = await prompts({
      type: "select",
      name: "model",
      message: "Select your preferred model:",
      choices: [
        { title: "Claude 4 Sonnet", value: "claude-sonnet-4-20250514" },
        {
          title: "Claude 3.5 Sonnet (Recommended)",
          value: "claude-3-5-sonnet-20241022",
        },
        {
          title: "Claude 3.5 Haiku",
          value: "claude-3-5-haiku-20241022",
        },
        { title: "claude-3 haiku", value: "claude-3-haiku-20240307" },
        { title: "Claude 3 Opus", value: "claude-3-opus-20240229" },
      ],
    });

    if (response.model) {
      this.config.setModel(response.model);
      console.log(chalk.green(`✅ Model set to: ${response.model}`));
    }
  }

  private async setMaxTokens(): Promise<void> {
    const response = await prompts({
      type: "number",
      name: "maxTokens",
      message: "Enter maximum tokens for responses:",
      initial: 4000,
    });

    if (response.maxTokens) {
      this.config.setMaxTokens(response.maxTokens);
      console.log(chalk.green(`✅ Max tokens set to: ${response.maxTokens}`));
    }
  }

  private async setModelProvider(): Promise<void> {
    const response = await prompts({
      type: "select",
      name: "provider",
      message: "Select model provider:",
      choices: [
        { title: "Local (Ollama)", value: "local" },
        { title: "Remote (Anthropic)", value: "remote" },
      ],
    });

    if (response.provider) {
      await this.config.setModelProvider(response.provider);
      console.log(chalk.green(`✅ Model provider set to: ${response.provider}`));
    }
  }

  private async setOllamaUrl(): Promise<void> {
    const response = await prompts({
      type: "text",
      name: "url",
      message: "Enter Ollama URL:",
      initial: "http://localhost:11434",
    });

    if (response.url) {
      await this.config.setOllamaUrl(response.url);
      console.log(chalk.green(`✅ Ollama URL set to: ${response.url}`));
    }
  }

  private async addContextPath(): Promise<void> {
    const response = await prompts({
      type: "text",
      name: "path",
      message: "Enter context path to add:",
    });

    if (response.path) {
      this.config.addContextPath(response.path);
      console.log(chalk.green(`✅ Added context path: ${response.path}`));
    }
  }

  private async removeContextPath(): Promise<void> {
    const contextPaths = this.config.getContextPaths();
    if (contextPaths.length === 0) {
      console.log(chalk.yellow("No context paths configured."));
      return;
    }

    const response = await prompts({
      type: "select",
      name: "path",
      message: "Select context path to remove:",
      choices: contextPaths.map((path) => ({ title: path, value: path })),
    });

    if (response.path) {
      this.config.removeContextPath(response.path);
      console.log(chalk.green(`✅ Removed context path: ${response.path}`));
    }
  }

  private showConfig(): void {
    console.log(chalk.blue("\n📋 Current Configuration:"));
    console.log(`Model Provider: ${this.config.getModelProvider()}`);
    console.log(
      `API Key: ${this.config.getApiKey() ? "✅ Set" : "❌ Not set"}`
    );
    console.log(`Model: ${this.config.getModel()}`);
    console.log(`Max Tokens: ${this.config.getMaxTokens()}`);
    if (this.config.getModelProvider() === 'local') {
      console.log(`Ollama URL: ${this.config.getOllamaUrl()}`);
    }
    console.log(
      `Debug Mode: ${this.config.isDebug() ? "✅ Enabled" : "❌ Disabled"}`
    );

    const contextPaths = this.config.getContextPaths();
    console.log(
      `Context Paths: ${contextPaths.length > 0 ? contextPaths.join(", ") : "None"}`
    );
    console.log();
  }

  private async executeLLMResponse(response: string): Promise<void> {
    console.log(chalk.blue("🔧 Executing LLM response..."));

    try {
      const result = await this.responseParser.parseAndExecute(response);

      if (result.success.length > 0) {
        console.log(
          chalk.green(
            `✅ Successfully executed ${result.success.length} operations:`
          )
        );
        result.success.forEach((op) => {
          console.log(`  - ${op.type}: ${op.filePath || op.package}`);
        });
      }

      if (result.failed.length > 0) {
        console.log(
          chalk.red(`❌ Failed to execute ${result.failed.length} operations:`)
        );
        result.failed.forEach((failure) => {
          console.log(`  - ${failure.operation.type}: ${failure.error}`);
        });
      }
    } catch (error) {
      console.error(chalk.red("❌ Error executing LLM response:"), error);
    }
  }

  private calculateCost(usage: TokenUsage): number {
    // Rough cost estimation for Claude 3.5 Sonnet
    const inputCostPer1k = 0.003;
    const outputCostPer1k = 0.015;

    return (
      (usage.inputTokens / 1000) * inputCostPer1k +
      (usage.outputTokens / 1000) * outputCostPer1k
    );
  }

  private showHelp(): void {
    console.log(chalk.blue("\n📖 Help:"));
    console.log("Available commands:");
    console.log("  help     - Show this help message");
    console.log("  quit     - Exit the chat");
    console.log("  exit     - Exit the chat");
    console.log();
  }
}

// Start the CLI
const cli = new PrettyCLI();
cli.init().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
