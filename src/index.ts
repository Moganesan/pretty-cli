#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import prompts from 'prompts';
import ora from 'ora';
import { DatabaseService } from './services/database.js';
import { AIService } from './services/ai.js';
import { ToolsService } from './services/tools.js';
import { ConfigService } from './config/index.js';
import { ProgressUtils } from './utils/progress.js';
import { logger } from './utils/logger.js';
import { Session, Message, TokenUsage } from './types/index.js';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';

class PrettyCLI {
  private config: ConfigService;
  private db: DatabaseService;
  private ai: AIService;
  private tools: ToolsService;
  private currentSession: Session | null = null;

  constructor() {
    const dataDirectory = path.join(process.cwd(), '.pretty-cli');
    this.config = new ConfigService(dataDirectory);
    this.db = new DatabaseService(dataDirectory);
    this.ai = new AIService(
      this.config.getApiKey(),
      this.config.getModel(),
      this.config.getMaxTokens(),
      this.db
    );
    this.tools = new ToolsService(this.db, process.cwd());

    // Set up logging
    if (this.config.isDebug()) {
      logger.info('Debug mode enabled');
    }
  }

  async init(): Promise<void> {
    logger.info('Initializing Pretty CLI...');

    const program = new Command();

    program
      .name('pretty')
      .description('A CLI code assistant with token optimization')
      .version('1.0.0');

    program
      .command('chat')
      .description('Start an interactive chat session')
      .option('-s, --session <id>', 'Resume a specific session')
      .action(async (options) => {
        await this.startChat(options.session);
      });

    program
      .command('run')
      .description('Run a single command')
      .argument('<prompt>', 'The prompt to execute')
      .option('-s, --session <id>', 'Use a specific session')
      .action(async (prompt, options) => {
        await this.runCommand(prompt, options.session);
      });

    program
      .command('sessions')
      .description('List all sessions')
      .action(async () => {
        await this.listSessions();
      });

    program
      .command('config')
      .description('Configure the CLI')
      .action(async () => {
        await this.configure();
      });

    program
      .command('usage')
      .description('Show token usage statistics')
      .action(async () => {
        await this.showUsage();
      });

    await program.parseAsync();
  }

  private async startChat(sessionId?: string): Promise<void> {
    console.log(chalk.blue('🤖 Pretty CLI - Your AI Code Assistant\n'));

    // Check API key
    if (!this.config.getApiKey()) {
      logger.error('No API key found. Please run "pretty config" to set up your API key.');
      console.log(chalk.red('❌ No API key found. Please run "pretty config" to set up your API key.'));
      return;
    }

    // Get or create session
    if (sessionId) {
      this.currentSession = await this.db.getSession(sessionId);
      if (!this.currentSession) {
        logger.error(`Session ${sessionId} not found.`);
        console.log(chalk.red(`❌ Session ${sessionId} not found.`));
        return;
      }
      logger.info(`Session resumed: ${this.currentSession.title}`);
      console.log(chalk.green(`📝 Resuming session: ${this.currentSession.title}`));
    } else {
      this.currentSession = await this.db.createSession({
        title: 'New Session',
        messageCount: 0,
        promptTokens: 0,
        completionTokens: 0,
        cost: 0,
      });
      logger.info(`New session created: ${this.currentSession.id}`);
      console.log(chalk.green(`📝 New session created: ${this.currentSession.id}`));
    }

    // Interactive chat loop
    while (true) {
      try {
        const response = await prompts({
          type: 'text',
          name: 'message',
          message: chalk.cyan('You:'),
          initial: '',
        });

        if (!response.message) continue;

        const message = response.message;

        if (message.toLowerCase() === 'quit' || message.toLowerCase() === 'exit') {
          break;
        }

        if (message.toLowerCase() === 'help') {
          this.showHelp();
          continue;
        }

        if (message.toLowerCase() === 'usage') {
          await this.showSessionUsage();
          continue;
        }

        await this.processMessage(message);
      } catch (error) {
        logger.error(`Chat error: ${error}`);
        console.error(chalk.red('Error:'), error);
      }
    }

    logger.info('Chat session ended');
    console.log(chalk.blue('👋 Goodbye!'));
  }

  private async runCommand(prompt: string, sessionId?: string): Promise<void> {
    if (!this.config.getApiKey()) {
      logger.error('No API key found. Please run "pretty config" to set up your API key.');
      console.log(chalk.red('❌ No API key found. Please run "pretty config" to set up your API key.'));
      return;
    }

    const session = sessionId 
      ? await this.db.getSession(sessionId)
      : await this.db.createSession({
          title: 'Single Command',
          messageCount: 0,
          promptTokens: 0,
          completionTokens: 0,
          cost: 0,
        });

    if (!session) {
      logger.error(`Session ${sessionId} not found.`);
      console.log(chalk.red(`❌ Session ${sessionId} not found.`));
      return;
    }

    logger.info(`Single command session: ${session.id}`);
    await this.processMessage(prompt, session);
  }

  private async processMessage(message: string, session?: Session): Promise<void> {
    const targetSession = session || this.currentSession;
    if (!targetSession) {
      logger.error('No active session.');
      console.log(chalk.red('❌ No active session.'));
      return;
    }

    logger.info(`Processing message for session: ${targetSession.id}`);

    try {
      // Save user message
      const userMessage = await this.db.createMessage({
        sessionId: targetSession.id,
        role: 'user',
        content: message,
      });

      logger.info(`Created user message for session: ${targetSession.id}`);

      // Get context files with progress
      const contextFiles = await ProgressUtils.withSpinner(
        'Loading context files...',
        async () => this.tools.getContextFiles(this.config.getContextPaths()),
        'Context files loaded'
      );

      logger.info(`Loaded ${contextFiles.length} context files`);

      // Generate AI response with progress
      const { content, usage } = await ProgressUtils.withAIProgress(
        async (updateProgress) => {
          updateProgress(25, 'Analyzing request...');
          
          // Get conversation history
          const messages = await this.db.getMessages(targetSession.id);
          updateProgress(50, 'Processing conversation history...');
          
          // Generate response
          const result = await this.ai.generateResponse(
            targetSession.id,
            message,
            contextFiles
          );
          
          updateProgress(100, 'Response generated');
          return result;
        },
        'AI processing'
      );

      // Save AI response
      const aiMessage = await this.db.createMessage({
        sessionId: targetSession.id,
        role: 'assistant',
        content,
        model: this.config.getModel(),
        provider: 'anthropic',
      });

      logger.info(`Created AI message for session: ${targetSession.id}`);

      // Update session
      targetSession.messageCount += 2;
      targetSession.promptTokens += usage.inputTokens;
      targetSession.completionTokens += usage.outputTokens;
      targetSession.cost += this.calculateCost(usage);
      await this.db.updateSession(targetSession);

      logger.info(`Updated session: ${targetSession.id} with ${usage.inputTokens + usage.outputTokens} tokens`);

      // Generate title if this is the first message
      if (targetSession.messageCount === 2) {
        const title = await this.ai.generateTitle(targetSession.id, message);
        targetSession.title = title;
        await this.db.updateSession(targetSession);
        logger.info(`Generated title for session: ${targetSession.id}`);
      }

      logger.info(`Token usage: ${usage.inputTokens} input, ${usage.outputTokens} output`);

      console.log(chalk.green('\n🤖 Assistant:'));
      console.log(content);
      console.log(chalk.gray(`\n📊 Tokens: ${usage.inputTokens} input, ${usage.outputTokens} output`));

    } catch (error) {
      logger.error(`Message processing error: ${error}`);
      console.error(chalk.red('Error:'), error);
    }
  }

  private async listSessions(): Promise<void> {
    logger.info('Listing sessions...');
    const sessions = await this.db.listSessions();
    
    if (sessions.length === 0) {
      logger.warn('No sessions found.');
      console.log(chalk.yellow('No sessions found.'));
      return;
    }

    logger.info(`Found ${sessions.length} sessions`);
    console.log(chalk.blue('\n📋 Sessions:\n'));
    sessions.forEach(session => {
      const date = new Date(session.updatedAt).toLocaleDateString();
      console.log(chalk.cyan(`${session.id.slice(0, 8)}...`));
      console.log(`  Title: ${session.title}`);
      console.log(`  Messages: ${session.messageCount}`);
      console.log(`  Tokens: ${session.promptTokens} input, ${session.completionTokens} output`);
      console.log(`  Cost: $${session.cost.toFixed(4)}`);
      console.log(`  Updated: ${date}\n`);
    });
  }

  private async configure(): Promise<void> {
    logger.info('Opening configuration...');
    console.log(chalk.blue('⚙️  Pretty CLI Configuration\n'));

    const response = await prompts({
      type: 'select',
      name: 'action',
      message: 'What would you like to configure?',
      choices: [
        { title: 'Set API Key', value: 'Set API Key' },
        { title: 'Set Model', value: 'Set Model' },
        { title: 'Set Max Tokens', value: 'Set Max Tokens' },
        { title: 'Add Context Path', value: 'Add Context Path' },
        { title: 'Remove Context Path', value: 'Remove Context Path' },
        { title: 'Show Current Config', value: 'Show Current Config' },
        { title: 'Back', value: 'Back' },
      ],
    });

    if (!response.action) return;

    switch (response.action) {
      case 'Set API Key':
        await this.setApiKey();
        break;
      case 'Set Model':
        await this.setModel();
        break;
      case 'Set Max Tokens':
        await this.setMaxTokens();
        break;
      case 'Add Context Path':
        await this.addContextPath();
        break;
      case 'Remove Context Path':
        await this.removeContextPath();
        break;
      case 'Show Current Config':
        this.showConfig();
        break;
    }
  }

  private async setApiKey(): Promise<void> {
    const response = await prompts({
      type: 'password',
      name: 'apiKey',
      message: 'Enter your Anthropic API key:',
      validate: (value:any) => value.length > 0 ? true : 'API key is required',
    });

    if (!response.apiKey) return;

    await this.config.setApiKey(response.apiKey);
    logger.success('API key saved!');
    console.log(chalk.green('✅ API key saved!'));
  }

  private async setModel(): Promise<void> {
    const response = await prompts({
      type: 'select',
      name: 'model',
      message: 'Select a model:',
      choices: [
        { title: 'Claude 3 Sonnet', value: 'claude-3-sonnet-20240229' },
        { title: 'Claude 3 Haiku', value: 'claude-3-haiku-20240307' },
        { title: 'Claude 3 Opus', value: 'claude-3-opus-20240229' },
      ],
      initial: this.config.getModel() === 'claude-3-sonnet-20240229' ? 0 : 
               this.config.getModel() === 'claude-3-haiku-20240307' ? 1 : 2,
    });

    if (!response.model) return;

    await this.config.setModel(response.model);
    logger.success('Model updated!');
    console.log(chalk.green('✅ Model updated!'));
  }

  private async setMaxTokens(): Promise<void> {
    const response = await prompts({
      type: 'number',
      name: 'maxTokens',
      message: 'Enter max tokens (1000-100000):',
      initial: this.config.getMaxTokens(),
      validate: (value:any) => value >= 1000 && value <= 100000 ? true : 'Must be between 1000 and 100000',
    });

    if (!response.maxTokens) return;

    await this.config.setMaxTokens(response.maxTokens);
    logger.success('Max tokens updated!');
    console.log(chalk.green('✅ Max tokens updated!'));
  }

  private async addContextPath(): Promise<void> {
    const response = await prompts({
      type: 'text',
      name: 'path',
      message: 'Enter context path (e.g., src/**/*.ts):',
      initial: '',
    });

    if (!response.path) return;

    await this.config.addContextPath(response.path);
    logger.success('Context path added!');
    console.log(chalk.green('✅ Context path added!'));
  }

  private async removeContextPath(): Promise<void> {
    const paths = this.config.getContextPaths();
    const response = await prompts({
      type: 'select',
      name: 'path',
      message: 'Select path to remove:',
      choices: paths.map(path => ({ title: path, value: path })),
    });

    if (!response.path) return;

    await this.config.removeContextPath(response.path);
    logger.success('Context path removed!');
    console.log(chalk.green('✅ Context path removed!'));
  }

  private showConfig(): void {
    const config = this.config.getConfig();
    logger.info('Current configuration:', config);
    console.log(chalk.blue('\n📋 Current Configuration:\n'));
    console.log(`API Key: ${config.apiKey ? '✅ Set' : '❌ Not set'}`);
    console.log(`Model: ${config.model}`);
    console.log(`Max Tokens: ${config.maxTokens}`);
    console.log(`Data Directory: ${config.dataDirectory}`);
    console.log(`Context Paths: ${config.contextPaths.join(', ')}`);
  }

  private async showUsage(): Promise<void> {
    logger.info('Showing usage statistics...');
    const totalUsage = await this.db.getTotalUsage();
    console.log(chalk.blue('\n📊 Token Usage Statistics:\n'));
    console.log(`Total Input Tokens: ${totalUsage.inputTokens.toLocaleString()}`);
    console.log(`Total Output Tokens: ${totalUsage.outputTokens.toLocaleString()}`);
    console.log(`Total Tokens: ${totalUsage.totalTokens.toLocaleString()}`);
    console.log(`Estimated Cost: $${this.calculateCost(totalUsage).toFixed(4)}`);
    
    logger.info(`Total token usage: ${totalUsage.inputTokens} input, ${totalUsage.outputTokens} output`);
  }

  private async showSessionUsage(): Promise<void> {
    if (!this.currentSession) {
      logger.warn('No active session.');
      console.log(chalk.yellow('No active session.'));
      return;
    }

    const usage = await this.db.getSessionUsage(this.currentSession.id);
    console.log(chalk.blue('\n📊 Session Usage:\n'));
    console.log(`Input Tokens: ${usage.inputTokens.toLocaleString()}`);
    console.log(`Output Tokens: ${usage.outputTokens.toLocaleString()}`);
    console.log(`Total Tokens: ${usage.totalTokens.toLocaleString()}`);
    console.log(`Estimated Cost: $${this.calculateCost(usage).toFixed(4)}`);
    
    logger.info(`Session token usage: ${usage.inputTokens} input, ${usage.outputTokens} output`);
  }

  private calculateCost(usage: TokenUsage): number {
    // Rough cost estimation for Claude 3 Sonnet
    const inputCostPer1k = 0.003;
    const outputCostPer1k = 0.015;
    
    return (usage.inputTokens / 1000) * inputCostPer1k + (usage.outputTokens / 1000) * outputCostPer1k;
  }

  private showHelp(): void {
    console.log(chalk.blue('\n📖 Help:\n'));
    console.log('Commands:');
    console.log('  help     - Show this help');
    console.log('  usage    - Show session usage');
    console.log('  quit     - Exit the chat');
    console.log('  exit     - Exit the chat');
    console.log('\nThe AI can help you with:');
    console.log('  - Reading and writing files');
    console.log('  - Running commands');
    console.log('  - Code analysis and suggestions');
    console.log('  - Project structure exploration');
  }
}

// Start the CLI
const cli = new PrettyCLI();
cli.init().catch((error) => {
  logger.error(`CLI initialization error: ${error}`);
  console.error(error);
}); 