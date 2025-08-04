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
        return JSON.parse(configData);
      }
    } catch (error) {
      console.warn('Error loading config, using defaults:', error);
    }

    // Default configuration
    return {
      apiKey: process.env.ANTHROPIC_API_KEY || '',
      model: 'claude-3-sonnet-20240229',
      maxTokens: 4000,
      contextPaths: [
        'package.json',
        'README.md',
        'PRETTY.md',
        '.prettyrc',
        'tsconfig.json',
        'src/**/*.ts',
        'src/**/*.js',
      ],
      dataDirectory: path.join(process.cwd(), '.pretty-cli'),
      debug: false,
    };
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
    this.config.contextPaths = this.config.contextPaths.filter(path => path !== contextPath);
    await this.saveConfig();
  }
} 