import { readFile, writeFile, stat, readdir, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { glob } from 'glob';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { Tool, ToolResult } from '../types/index.js';
import { DatabaseService } from './database.js';
import { ErrorUtils } from '../utils/errors.js';

const execAsync = promisify(exec);

export class ToolsService {
  private db: DatabaseService;
  private workingDir: string;

  constructor(db: DatabaseService, workingDir: string) {
    this.db = db;
    this.workingDir = workingDir;
  }

  getTools(): Tool[] {
    return [
      {
        name: 'read_file',
        description: 'Read the contents of a file',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Path to the file to read',
            },
          },
          required: ['path'],
        },
        execute: this.readFile.bind(this),
      },
      {
        name: 'write_file',
        description: 'Write or update a file',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Path to the file to write',
            },
            content: {
              type: 'string',
              description: 'Content to write to the file',
            },
            sessionId: {
              type: 'string',
              description: 'Session ID for tracking changes',
            },
          },
          required: ['path', 'content', 'sessionId'],
        },
        execute: this.writeFile.bind(this),
      },
      {
        name: 'move_file',
        description: 'Move a file from one location to another',
        parameters: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: 'Source file path',
            },
            destination: {
              type: 'string',
              description: 'Destination file path',
            },
            sessionId: {
              type: 'string',
              description: 'Session ID for tracking changes',
            },
          },
          required: ['source', 'destination', 'sessionId'],
        },
        execute: this.moveFile.bind(this),
      },
      {
        name: 'list_files',
        description: 'List files in a directory',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Path to the directory to list',
            },
            pattern: {
              type: 'string',
              description: 'File pattern to match (optional)',
            },
          },
          required: ['path'],
        },
        execute: this.listFiles.bind(this),
      },
      {
        name: 'search_files',
        description: 'Search for files by pattern',
        parameters: {
          type: 'object',
          properties: {
            pattern: {
              type: 'string',
              description: 'File pattern to search for',
            },
            directory: {
              type: 'string',
              description: 'Directory to search in (optional)',
            },
          },
          required: ['pattern'],
        },
        execute: this.searchFiles.bind(this),
      },
      {
        name: 'run_command',
        description: 'Execute a shell command',
        parameters: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              description: 'Command to execute',
            },
            cwd: {
              type: 'string',
              description: 'Working directory (optional)',
            },
          },
          required: ['command'],
        },
        execute: this.runCommand.bind(this),
      },
    ];
  }

  private async readFile(params: { path: string }): Promise<ToolResult> {
    try {
      const filePath = path.resolve(this.workingDir, params.path);
      
      if (!existsSync(filePath)) {
        return {
          toolCallId: '',
          content: `File not found: ${params.path}`,
          isError: true,
        };
      }

      const stats = await stat(filePath);
      if (!stats.isFile()) {
        return {
          toolCallId: '',
          content: `Path is not a file: ${params.path}`,
          isError: true,
        };
      }

      const content = await readFile(filePath, 'utf-8');
      return {
        toolCallId: '',
        content: `File: ${params.path}\n\n${content}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          toolCallId: '',
          content: `Error reading file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: '',
        content: `Error reading file: ${error}`,
        isError: true,
      };
    }
  }

  private async writeFile(params: { path: string; content: string; sessionId: string }): Promise<ToolResult> {
    try {
      const filePath = path.resolve(this.workingDir, params.path);
      const dir = path.dirname(filePath);
      
      // Ensure directory exists
      await mkdir(dir, { recursive: true });

      // Read existing content if file exists
      let existingContent = '';
      if (existsSync(filePath)) {
        existingContent = await readFile(filePath, 'utf-8');
      }

      // Write new content
      await writeFile(filePath, params.content, 'utf-8');

      // Track file version
      if (existingContent !== params.content) {
        await this.db.createFileVersion({
          sessionId: params.sessionId,
          path: params.path,
          content: params.content,
          version: 0, // Will be incremented by database
        });
      }

      return {
        toolCallId: '',
        content: `File written successfully: ${params.path}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          toolCallId: '',
          content: `Error writing file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: '',
        content: `Error writing file: ${error}`,
        isError: true,
      };
    }
  }

  private async moveFile(params: { source: string; destination: string; sessionId: string }): Promise<ToolResult> {
    try {
      const sourcePath = path.resolve(this.workingDir, params.source);
      const destPath = path.resolve(this.workingDir, params.destination);
      
      // Check if source file exists
      if (!existsSync(sourcePath)) {
        return {
          toolCallId: '',
          content: `Source file not found: ${params.source}`,
          isError: true,
        };
      }

      // Ensure destination directory exists
      const destDir = path.dirname(destPath);
      await mkdir(destDir, { recursive: true });

      // Read source file content for tracking
      const sourceContent = await readFile(sourcePath, 'utf-8');

      // Move the file using native fs.rename
      await rename(sourcePath, destPath);

      // Track file version
      await this.db.createFileVersion({
        sessionId: params.sessionId,
        path: params.destination,
        content: sourceContent,
        version: 0, // Will be incremented by database
      });

      return {
        toolCallId: '',
        content: `File moved successfully from ${params.source} to ${params.destination}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.source);
      } catch (domError: any) {
        return {
          toolCallId: '',
          content: `Error moving file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: '',
        content: `Error moving file: ${error}`,
        isError: true,
      };
    }
  }

  private async listFiles(params: { path: string; pattern?: string }): Promise<ToolResult> {
    try {
      const dirPath = path.resolve(this.workingDir, params.path);
      
      if (!existsSync(dirPath)) {
        return {
          toolCallId: '',
          content: `Directory not found: ${params.path}`,
          isError: true,
        };
      }

      const stats = await stat(dirPath);
      if (!stats.isDirectory()) {
        return {
          toolCallId: '',
          content: `Path is not a directory: ${params.path}`,
          isError: true,
        };
      }

      let files: string[];
      if (params.pattern) {
        const pattern = path.join(dirPath, params.pattern);
        files = await glob(pattern, { nodir: true });
      } else {
        files = await readdir(dirPath);
        files = files.filter(file => !file.startsWith('.'));
      }

      const fileList = files.map(file => {
        const fullPath = path.join(dirPath, file);
        const relativePath = path.relative(this.workingDir, fullPath);
        return relativePath;
      }).join('\n');

      return {
        toolCallId: '',
        content: `Files in ${params.path}:\n${fileList}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any ) {
        return {
          toolCallId: '',
          content: `Error listing files: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: '',
        content: `Error listing files: ${error}`,
        isError: true,
      };
    }
  }

  private async searchFiles(params: { pattern: string; directory?: string }): Promise<ToolResult> {
    try {
      const searchDir = params.directory ? path.resolve(this.workingDir, params.directory) : this.workingDir;
      const pattern = path.join(searchDir, params.pattern);
      
      const files = await glob(pattern, { nodir: true });
      const relativeFiles = files.map(file => path.relative(this.workingDir, file));

      return {
        toolCallId: '',
        content: `Files matching pattern "${params.pattern}":\n${relativeFiles.join('\n')}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: '',
        content: `Error searching files: ${error}`,
        isError: true,
      };
    }
  }

  private async runCommand(params: { command: string; cwd?: string }): Promise<ToolResult> {
    try {
      const workingDir = params.cwd ? path.resolve(this.workingDir, params.cwd) : this.workingDir;
      
      const { stdout, stderr } = await execAsync(params.command, {
        cwd: workingDir,
        timeout: 30000, // 30 second timeout
      });

      let output = '';
      if (stdout) output += stdout;
      if (stderr) output += `\nSTDERR:\n${stderr}`;

      return {
        toolCallId: '',
        content: `Command executed: ${params.command}\n\n${output}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: '',
        content: `Error executing command: ${error}`,
        isError: true,
      };
    }
  }

  async getContextFiles(contextPaths: string[]): Promise<{ path: string; content: string; type: 'config' | 'code' | 'documentation' }[]> {
    const contextFiles: { path: string; content: string; type: 'config' | 'code' | 'documentation' }[] = [];

    for (const contextPath of contextPaths) {
      try {
        const fullPath = path.resolve(this.workingDir, contextPath);
        
        if (existsSync(fullPath)) {
          const stats = await stat(fullPath);
          
          if (stats.isFile()) {
            const content = await readFile(fullPath, 'utf-8');
            const type = this.getFileType(contextPath);
            contextFiles.push({ path: contextPath, content, type });
          } else if (stats.isDirectory()) {
            // If it's a directory, read all files in it
            const files = await glob(path.join(fullPath, '**/*'), { nodir: true });
            for (const file of files) {
              const relativePath = path.relative(this.workingDir, file);
              const content = await readFile(file, 'utf-8');
              const type = this.getFileType(relativePath);
              contextFiles.push({ path: relativePath, content, type });
            }
          }
        }
      } catch (error) {
        console.warn(`Warning: Could not read context file ${contextPath}:`, error);
      }
    }

    return contextFiles;
  }

  private getFileType(filePath: string): 'config' | 'code' | 'documentation' {
    const ext = path.extname(filePath).toLowerCase();
    const fileName = path.basename(filePath).toLowerCase();

    if (fileName.includes('config') || fileName.includes('package') || ext === '.json' || ext === '.yaml' || ext === '.yml') {
      return 'config';
    }

    if (fileName.includes('readme') || fileName.includes('docs') || ext === '.md') {
      return 'documentation';
    }

    return 'code';
  }
}