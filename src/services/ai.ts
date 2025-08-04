import Anthropic from '@anthropic-ai/sdk';
import { Message, TokenUsage, ContextFile } from '../types/index.js';
import { DatabaseService } from './database.js';
import { RequestDeduplicator } from '../utils/memoize.js';
import { ErrorUtils } from '../utils/errors.js';

export class AIService {
  private client: Anthropic;
  private db: DatabaseService;
  private model: string;
  private maxTokens: number;

  constructor(apiKey: string, model: string, maxTokens: number, db: DatabaseService) {
    this.client = new Anthropic({ apiKey });
    this.db = db;
    this.model = model;
    this.maxTokens = maxTokens;
  }

  async generateResponse(
    sessionId: string,
    userMessage: string,
    contextFiles: ContextFile[] = []
  ): Promise<{ content: string; usage: TokenUsage }> {
    try {
      // Get conversation history with deduplication
      const messages = await RequestDeduplicator.deduplicateDbQuery(
        'getMessages',
        [sessionId],
        () => this.db.getMessages(sessionId)
      );
      
      // Apply conversation summarization if needed
      const optimizedMessages = await this.optimizeConversationHistory(messages, sessionId);
      
      // Build system prompt with context
      const systemPrompt = this.buildSystemPrompt(contextFiles);
      
      // Prepare messages for Claude
      const claudeMessages = this.prepareMessagesForClaude(optimizedMessages, userMessage);
      
      // Make API call with deduplication
      const response = await RequestDeduplicator.deduplicateApiCall(
        'generateResponse',
        { sessionId, userMessage, systemPrompt },
        () => this.client.messages.create({
          model: this.model,
          max_tokens: this.maxTokens,
          system: systemPrompt,
          messages: claudeMessages,
        })
      );

      // Track token usage
      const usage: TokenUsage = {
        inputTokens: response.usage?.input_tokens || 0,
        outputTokens: response.usage?.output_tokens || 0,
        totalTokens: response.usage?.input_tokens + response.usage?.output_tokens || 0,
      };

      await this.db.trackUsage(sessionId, usage);

      return {
        content: response.content[0]?.text || '',
        usage,
      };
    } catch (error) {
      console.error('AI Service Error:', error);
      throw ErrorUtils.handleAPIError(error, 'AI');
    }
  }

  private async optimizeConversationHistory(messages: Message[], sessionId: string): Promise<Message[]> {
    const totalTokens = messages.reduce((sum, msg) => sum + msg.content.length / 4, 0);
    const maxHistoryTokens = 8000; // Keep history under 8k tokens

    if (totalTokens > maxHistoryTokens) {
      // Get session to check if we already have a summary
      const session = await RequestDeduplicator.deduplicateDbQuery(
        'getSession',
        [sessionId],
        () => this.db.getSession(sessionId)
      );
      
      if (session?.summaryMessageId) {
        // Find the summary message and return only messages after it
        const summaryIndex = messages.findIndex(msg => msg.id === session.summaryMessageId);
        if (summaryIndex !== -1) {
          return messages.slice(summaryIndex);
        }
      }

      // Create a summary if we don't have one
      const summary = await this.createConversationSummary(messages);
      
      // Update session with summary message ID
      if (session) {
        session.summaryMessageId = summary.id;
        await this.db.updateSession(session);
      }

      // Return only the summary and recent messages
      return [summary, ...messages.slice(-5)]; // Keep last 5 messages
    }

    return messages;
  }

  private async createConversationSummary(messages: Message[]): Promise<Message> {
    const summaryPrompt = `Provide a concise summary of this conversation focusing on:
1. What the user is trying to accomplish
2. Key decisions made
3. Files being worked on
4. Current state and next steps

Keep the summary under 200 words.`;

    const summaryMessage: Omit<Message, 'id' | 'createdAt' | 'updatedAt'> = {
      sessionId: messages[0]?.sessionId || '',
      role: 'assistant',
      content: summaryPrompt,
      model: this.model,
      provider: 'anthropic',
    };

    return await this.db.createMessage(summaryMessage);
  }

  private buildSystemPrompt(contextFiles: ContextFile[]): string {
    let prompt = `You are Pretty CLI, a helpful code assistant. You help users with software development tasks.

IMPORTANT GUIDELINES:
- Be concise and direct
- Focus only on the specific request
- Minimize token usage while maintaining quality
- Use available tools when needed
- Follow existing code patterns and conventions
- Don't explain unless asked
- Provide working code immediately

`;

    if (contextFiles.length > 0) {
      prompt += `\nPROJECT CONTEXT:\n`;
      contextFiles.forEach(file => {
        prompt += `\n# ${file.path}\n${file.content}\n`;
      });
    }

    prompt += `\nTOOLS AVAILABLE:
- read_file: Read file contents
- write_file: Write or update files
- move_file: Move files from one location to another
- list_files: List directory contents
- search_files: Search for files by pattern
- run_command: Execute shell commands

Use tools when needed to complete tasks efficiently.`;

    return prompt;
  }

  private prepareMessagesForClaude(messages: Message[], userMessage: string): any[] {
    const claudeMessages: any[] = [];

    // Add conversation history
    messages.forEach(msg => {
      claudeMessages.push({
        role: msg.role,
        content: msg.content,
      });
    });

    // Add current user message
    claudeMessages.push({
      role: 'user',
      content: userMessage,
    });

    return claudeMessages;
  }

  async summarizeSession(sessionId: string): Promise<string> {
    try {
      const messages = await RequestDeduplicator.deduplicateDbQuery(
        'getMessages',
        [sessionId],
        () => this.db.getMessages(sessionId)
      );
      
      if (messages.length === 0) {
        return 'No messages to summarize.';
      }

      const summaryPrompt = `Summarize this conversation in a concise way that would be helpful for continuing the work. Focus on:
- What the user is trying to accomplish
- Key decisions and changes made
- Files being worked on
- Current state and next steps

Keep it under 150 words.`;

      const response = await RequestDeduplicator.deduplicateApiCall(
        'summarizeSession',
        { sessionId, summaryPrompt },
        () => this.client.messages.create({
          model: this.model,
          max_tokens: 300,
          messages: [
            {
              role: 'user',
              content: summaryPrompt + '\n\n' + messages.map(m => `${m.role}: ${m.content}`).join('\n\n'),
            },
          ],
        })
      );

      return response.content[0]?.text || 'Summary generation failed.';
    } catch (error) {
      console.error('Summary generation error:', error);
      throw ErrorUtils.handleAPIError(error, 'Summary');
    }
  }

  async generateTitle(sessionId: string, firstMessage: string): Promise<string> {
    try {
      const response = await RequestDeduplicator.deduplicateApiCall(
        'generateTitle',
        { firstMessage },
        () => this.client.messages.create({
          model: this.model,
          max_tokens: 50,
          messages: [
            {
              role: 'user',
              content: `Generate a short, descriptive title (max 5 words) for this conversation: "${firstMessage}"`,
            },
          ],
        })
      );

      return response.content[0]?.text?.trim() || 'Untitled Session';
    } catch (error) {
      console.error('Title generation error:', error);
      throw ErrorUtils.handleAPIError(error, 'Title Generation');
    }
  }
} 