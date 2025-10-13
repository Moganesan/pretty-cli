export interface Session {
  id: string;
  title: string;
  parentSessionId?: string;
  messageCount: number;
  promptTokens: number;
  completionTokens: number;
  cost: number;
  summaryMessageId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  model?: string;
  provider?: string;
  toolCalls?: ToolCall[];
  toolResults?: ToolResult[];
  finishedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ToolCall {
  id: string;
  name: string;
  input: string;
}

export interface ToolResult {
  content: string | string[] | any;
}

export interface FileVersion {
  id: string;
  sessionId: string;
  path: string;
  content: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ContextFile {
  path: string;
  content: string;
  type: 'config' | 'code' | 'documentation';
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, any>;
  execute: (params: any) => Promise<ToolResult>;
}

export interface Config {
  apiKey: string;
  model: string;
  maxTokens: number;
  contextPaths: string[];
  dataDirectory: string;
  debug: boolean;
  modelProvider: 'local' | 'remote';
  openaiApiBase?: string;
}

export interface SessionManager {
  createSession(title: string): Promise<Session>;
  getSession(id: string): Promise<Session>;
  listSessions(): Promise<Session[]>;
  updateSession(session: Session): Promise<Session>;
  deleteSession(id: string): Promise<void>;
}

export interface MessageManager {
  createMessage(sessionId: string, message: Omit<Message, 'id' | 'createdAt' | 'updatedAt'>): Promise<Message>;
  getMessages(sessionId: string): Promise<Message[]>;
  updateMessage(message: Message): Promise<Message>;
  deleteMessage(id: string): Promise<void>;
}

export interface FileManager {
  createVersion(sessionId: string, path: string, content: string): Promise<FileVersion>;
  getVersions(path: string): Promise<FileVersion[]>;
  getLatestVersion(path: string): Promise<FileVersion | null>;
  listSessionFiles(sessionId: string): Promise<FileVersion[]>;
}

export interface TokenTracker {
  trackUsage(sessionId: string, usage: TokenUsage): Promise<void>;
  getSessionUsage(sessionId: string): Promise<TokenUsage>;
  getTotalUsage(): Promise<TokenUsage>;
} 