import Database from 'sqlite3';
import { Session, Message, FileVersion, TokenUsage } from '../types/index.js';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { mkdir } from 'node:fs/promises';

export class DatabaseService {
  private db!: Database.Database;
  private dbPath: string;

  constructor(dataDirectory: string) {
    this.dbPath = path.join(dataDirectory, 'pretty-cli.db');
    this.ensureDataDirectory(dataDirectory);
    this.initDatabase();
  }

  private async ensureDataDirectory(dataDirectory: string): Promise<void> {
    try {
      await mkdir(dataDirectory, { recursive: true });
    } catch {
      // Directory already exists or cannot be created
    }
  }

  private initDatabase(): void {
    this.db = new Database.Database(this.dbPath);
    this.createTables();
  }

  private createTables(): void {
    const createTablesSQL = `
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        parent_session_id TEXT,
        title TEXT NOT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cost REAL NOT NULL DEFAULT 0.0,
        summary_message_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        model TEXT,
        provider TEXT,
        tool_calls TEXT,
        tool_results TEXT,
        finished_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_versions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        path TEXT NOT NULL,
        content TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE,
        UNIQUE(path, session_id, version)
      );

      CREATE TABLE IF NOT EXISTS token_usage (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages (session_id);
      CREATE INDEX IF NOT EXISTS idx_file_versions_session_id ON file_versions (session_id);
      CREATE INDEX IF NOT EXISTS idx_file_versions_path ON file_versions (path);
      CREATE INDEX IF NOT EXISTS idx_token_usage_session_id ON token_usage (session_id);
    `;

    this.db.exec(createTablesSQL, (err) => {
      if (err) {
        console.error('Error creating tables:', err);
      }
    });
  }

  // Session Management
  async createSession(session: Omit<Session, 'id' | 'createdAt' | 'updatedAt'>): Promise<Session> {
    const now = Date.now();
    const newSession: Session = {
      ...session,
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
    };

    return new Promise((resolve, reject) => {
      this.db.run(
        `INSERT INTO sessions (id, parent_session_id, title, message_count, prompt_tokens, completion_tokens, cost, summary_message_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newSession.id,
          newSession.parentSessionId || null,
          newSession.title,
          newSession.messageCount,
          newSession.promptTokens,
          newSession.completionTokens,
          newSession.cost,
          newSession.summaryMessageId || null,
          newSession.createdAt,
          newSession.updatedAt,
        ],
        function (err) {
          if (err) reject(err);
          else resolve(newSession);
        }
      );
    });
  }

  async getSession(id: string): Promise<Session | null> {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT * FROM sessions WHERE id = ?',
        [id],
        (err, row) => {
          if (err) reject(err);
          else resolve(row as Session | null);
        }
      );
    });
  }

  async listSessions(): Promise<Session[]> {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM sessions ORDER BY updated_at DESC',
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows as Session[]);
        }
      );
    });
  }

  async updateSession(session: Session): Promise<Session> {
    const updatedSession = { ...session, updatedAt: Date.now() };

    return new Promise((resolve, reject) => {
      this.db.run(
        `UPDATE sessions SET 
         parent_session_id = ?, title = ?, message_count = ?, prompt_tokens = ?, 
         completion_tokens = ?, cost = ?, summary_message_id = ?, updated_at = ?
         WHERE id = ?`,
        [
          updatedSession.parentSessionId || null,
          updatedSession.title,
          updatedSession.messageCount,
          updatedSession.promptTokens,
          updatedSession.completionTokens,
          updatedSession.cost,
          updatedSession.summaryMessageId || null,
          updatedSession.updatedAt,
          updatedSession.id,
        ],
        function (err) {
          if (err) reject(err);
          else resolve(updatedSession);
        }
      );
    });
  }

  async deleteSession(id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.db.run('DELETE FROM sessions WHERE id = ?', [id], (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  // Message Management
  async createMessage(message: Omit<Message, 'id' | 'createdAt' | 'updatedAt'>): Promise<Message> {
    const now = Date.now();
    const newMessage: Message = {
      ...message,
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
    };

    return new Promise((resolve, reject) => {
      this.db.run(
        `INSERT INTO messages (id, session_id, role, content, model, provider, tool_calls, tool_results, finished_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newMessage.id,
          newMessage.sessionId,
          newMessage.role,
          newMessage.content,
          newMessage.model || null,
          newMessage.provider || null,
          newMessage.toolCalls ? JSON.stringify(newMessage.toolCalls) : null,
          newMessage.toolResults ? JSON.stringify(newMessage.toolResults) : null,
          newMessage.finishedAt || null,
          newMessage.createdAt,
          newMessage.updatedAt,
        ],
        function (err) {
          if (err) reject(err);
          else resolve(newMessage);
        }
      );
    });
  }

  async getMessages(sessionId: string): Promise<Message[]> {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC',
        [sessionId],
        (err, rows) => {
          if (err) reject(err);
          else {
            const messages = rows.map((row: any) => ({
              ...row,
              toolCalls: row.tool_calls ? JSON.parse(row.tool_calls) : undefined,
              toolResults: row.tool_results ? JSON.parse(row.tool_results) : undefined,
            }));
            resolve(messages as Message[]);
          }
        }
      );
    });
  }

  async updateMessage(message: Message): Promise<Message> {
    const updatedMessage = { ...message, updatedAt: Date.now() };

    return new Promise((resolve, reject) => {
      this.db.run(
        `UPDATE messages SET 
         role = ?, content = ?, model = ?, provider = ?, tool_calls = ?, 
         tool_results = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          updatedMessage.role,
          updatedMessage.content,
          updatedMessage.model || null,
          updatedMessage.provider || null,
          updatedMessage.toolCalls ? JSON.stringify(updatedMessage.toolCalls) : null,
          updatedMessage.toolResults ? JSON.stringify(updatedMessage.toolResults) : null,
          updatedMessage.finishedAt || null,
          updatedMessage.updatedAt,
          updatedMessage.id,
        ],
        function (err) {
          if (err) reject(err);
          else resolve(updatedMessage);
        }
      );
    });
  }

  // File Version Management
  async createFileVersion(fileVersion: Omit<FileVersion, 'id' | 'createdAt' | 'updatedAt'>): Promise<FileVersion> {
    const now = Date.now();
    const newFileVersion: FileVersion = {
      ...fileVersion,
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
    };

    return new Promise((resolve, reject) => {
      this.db.run(
        `INSERT INTO file_versions (id, session_id, path, content, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          newFileVersion.id,
          newFileVersion.sessionId,
          newFileVersion.path,
          newFileVersion.content,
          newFileVersion.version,
          newFileVersion.createdAt,
          newFileVersion.updatedAt,
        ],
        function (err) {
          if (err) reject(err);
          else resolve(newFileVersion);
        }
      );
    });
  }

  async getVersions(path: string): Promise<FileVersion[]> {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM file_versions WHERE path = ? ORDER BY version DESC',
        [path],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows as FileVersion[]);
        }
      );
    });
  }

  async getLatestVersion(path: string): Promise<FileVersion | null> {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT * FROM file_versions WHERE path = ? ORDER BY version DESC LIMIT 1',
        [path],
        (err, row) => {
          if (err) reject(err);
          else resolve(row as FileVersion | null);
        }
      );
    });
  }

  async listSessionFiles(sessionId: string): Promise<FileVersion[]> {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM file_versions WHERE session_id = ? ORDER BY path, version DESC',
        [sessionId],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows as FileVersion[]);
        }
      );
    });
  }

  // Token Usage Tracking
  async trackUsage(sessionId: string, usage: TokenUsage): Promise<void> {
    const now = Date.now();

    return new Promise((resolve, reject) => {
      this.db.run(
        `INSERT INTO token_usage (id, session_id, input_tokens, output_tokens, total_tokens, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidv4(), sessionId, usage.inputTokens, usage.outputTokens, usage.totalTokens, now],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  }

  async getSessionUsage(sessionId: string): Promise<TokenUsage> {
    return new Promise((resolve, reject) => {
      this.db.get(
        `SELECT 
         SUM(input_tokens) as input_tokens,
         SUM(output_tokens) as output_tokens,
         SUM(total_tokens) as total_tokens
         FROM token_usage WHERE session_id = ?`,
        [sessionId],
        (err, row: any) => {
          if (err) reject(err);
          else {
            resolve({
              inputTokens: row?.input_tokens || 0,
              outputTokens: row?.output_tokens || 0,
              totalTokens: row?.total_tokens || 0,
            });
          }
        }
      );
    });
  }

  async getTotalUsage(): Promise<TokenUsage> {
    return new Promise((resolve, reject) => {
      this.db.get(
        `SELECT 
         SUM(input_tokens) as input_tokens,
         SUM(output_tokens) as output_tokens,
         SUM(total_tokens) as total_tokens
         FROM token_usage`,
        (err, row: any) => {
          if (err) reject(err);
          else {
            resolve({
              inputTokens: row?.input_tokens || 0,
              outputTokens: row?.output_tokens || 0,
              totalTokens: row?.total_tokens || 0,
            });
          }
        }
      );
    });
  }

  close(): void {
    this.db.close();
  }
} 