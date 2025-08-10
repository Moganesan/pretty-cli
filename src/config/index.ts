import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync as syncReadFile } from 'node:fs';
import path from 'path';
import { Config } from '../types/index.js';

export class ConfigService {
  private configPath: string;
  private config: Config;

  constructor(dataDirectory: string) {
    this.configPath = path.join(dataDirectory, 'config.json');
    this.config = this.loadConfig();
  }

  private loadConfig(): Config {
    try {
      if (existsSync(this.configPath)) {
        const configData = syncReadFile(this.configPath, 'utf-8');
        const parsedConfig = JSON.parse(configData);
        return parsedConfig;
      }
    } catch (error) {
      console.warn('Error loading config, using defaults:', error);
    }

    // Default configuration
    const defaultConfig = {
      apiKey: process.env.ANTHROPIC_API_KEY || '',
      model: 'claude-3-5-haiku-20241022',
      maxTokens: 8000,
      contextPaths: [
        'package.json',
        'tsconfig.json',
        'vite.config.ts',
        'src/components/ui/spec.md',
      ],
      dataDirectory: path.join(process.cwd(), '.pretty-cli'),
      debug: false,
    };

    return defaultConfig;
  }

  // Method to initialize config file if it doesn't exist
  async initializeConfigIfNeeded(): Promise<void> {
    if (!existsSync(this.configPath) && this.config.apiKey) {
      await this.saveConfig();
    }
  }

  // Method to clear invalid API key
  async clearApiKey(): Promise<void> {
    this.config.apiKey = '';
    await this.saveConfig();
  }

  // Method to check if API key is valid (basic validation)
  isApiKeyValid(): boolean {
    return (
      typeof this.config.apiKey === 'string' &&
      (this.config.apiKey.startsWith('sk-ant-api') ||
        this.config.apiKey.startsWith('sk-ant-'))
    );
  }

  async saveConfig(): Promise<void> {
    try {
      await mkdir(path.dirname(this.configPath), { recursive: true });
      await writeFile(this.configPath, JSON.stringify(this.config, null, 2));
    } catch (error) {
      console.error('Error saving config:', error);
    }
  }

  getConfig(): Config {
    return { ...this.config };
  }

  updateConfig(updates: Partial<Config>): void {
    this.config = { ...this.config, ...updates };
  }

  getApiKey(): string {
    return this.config.apiKey;
  }

  getModel(): string {
    return this.config.model;
  }

  getMaxTokens(): number {
    return this.config.maxTokens;
  }

  getContextPaths(): string[] {
    return this.config.contextPaths;
  }

  getDataDirectory(): string {
    return this.config.dataDirectory;
  }

  isDebug(): boolean {
    return this.config.debug;
  }

  async setApiKey(apiKey: string): Promise<void> {
    this.config.apiKey = apiKey;
    await this.saveConfig();
  }

  async setModel(model: string): Promise<void> {
    this.config.model = model;
    await this.saveConfig();
  }

  async setMaxTokens(maxTokens: number): Promise<void> {
    this.config.maxTokens = maxTokens;
    await this.saveConfig();
  }

  async addContextPath(contextPath: string): Promise<void> {
    if (!this.config.contextPaths.includes(contextPath)) {
      this.config.contextPaths.push(contextPath);
      await this.saveConfig();
    }
  }

  async removeContextPath(contextPath: string): Promise<void> {
    this.config.contextPaths = this.config.contextPaths.filter(
      (path) => path !== contextPath,
    );
    await this.saveConfig();
  }
}
