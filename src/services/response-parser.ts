import { ToolsService } from './tools.js';
import { logger } from '../utils/logger.js';
import path from 'path';

export interface ParsedOperation {
  type: 'write' | 'delete' | 'rename' | 'add-dependency' | 'remove-dependency';
  filePath?: string;
  content?: string;
  package?: string;
  originalPath?: string;
  newPath?: string;
  sessionId?: string;
}

export class ResponseParser {
  private tools: ToolsService;

  constructor(tools: ToolsService) {
    this.tools = tools;
  }

  /**
   * Parse LLM response and extract file operations
   */
  parseResponse(response: string): ParsedOperation[] {
    const operations: ParsedOperation[] = [];
    
    // Split response into lines
    const lines = response.split('\n');
    
    for (const line of lines) {
      const operation = this.parseLine(line);
      if (operation) {
        operations.push(operation);
      }
    }
    
    return operations;
  }

  /**
   * Parse a single line for file operations
   */
  private parseLine(line: string): ParsedOperation | null {
    const trimmed = line.trim();
    
    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) {
      return null;
    }

    // Pattern: filepath -> content
    const fileOperationMatch = trimmed.match(/^([^\s]+\.(tsx?|jsx?|css|json|md))\s*->\s*(.+)$/);
    if (fileOperationMatch) {
      const [, filePath, , content] = fileOperationMatch;
      return {
        type: 'write',
        filePath: filePath.trim(),
        content: content.trim(),
        sessionId: this.generateSessionId()
      };
    }

    // Pattern: DELETE: filepath
    const deleteMatch = trimmed.match(/^DELETE:\s*([^\s]+\.(tsx?|jsx?|css|json|md))$/i);
    if (deleteMatch) {
      return {
        type: 'delete',
        filePath: deleteMatch[1].trim(),
        sessionId: this.generateSessionId()
      };
    }

    // Pattern: RENAME: oldpath -> newpath
    const renameMatch = trimmed.match(/^RENAME:\s*([^\s]+)\s*->\s*([^\s]+)$/i);
    if (renameMatch) {
      return {
        type: 'rename',
        originalPath: renameMatch[1].trim(),
        newPath: renameMatch[2].trim(),
        sessionId: this.generateSessionId()
      };
    }

    // Pattern: ADD: package@version
    const addPackageMatch = trimmed.match(/^ADD:\s*([^@]+@[^\s]+)$/i);
    if (addPackageMatch) {
      return {
        type: 'add-dependency',
        package: addPackageMatch[1].trim(),
        sessionId: this.generateSessionId()
      };
    }

    // Pattern: REMOVE: package
    const removePackageMatch = trimmed.match(/^REMOVE:\s*([^\s]+)$/i);
    if (removePackageMatch) {
      return {
        type: 'remove-dependency',
        package: removePackageMatch[1].trim(),
        sessionId: this.generateSessionId()
      };
    }

    return null;
  }

  /**
   * Execute parsed operations
   */
  async executeOperations(operations: ParsedOperation[]): Promise<{
    success: ParsedOperation[];
    failed: Array<{ operation: ParsedOperation; error: string }>;
  }> {
    const success: ParsedOperation[] = [];
    const failed: Array<{ operation: ParsedOperation; error: string }> = [];

    for (const operation of operations) {
      try {
        await this.executeOperation(operation);
        success.push(operation);
        logger.info(`✅ Executed operation: ${operation.type} ${operation.filePath || operation.package}`);
      } catch (error:any) {
        failed.push({ operation, error: error.message });
        logger.error(`❌ Failed operation: ${operation.type} ${operation.filePath || operation.package} - ${error.message}`);
      }
    }

    return { success, failed };
  }

  /**
   * Execute a single operation
   */
  private async executeOperation(operation: ParsedOperation): Promise<void> {
    switch (operation.type) {
      case 'write':
        if (!operation.filePath || !operation.content) {
          throw new Error('Missing filePath or content for write operation');
        }
        await this.writeFile(operation.filePath, operation.content, operation.sessionId!);
        break;

      case 'delete':
        if (!operation.filePath) {
          throw new Error('Missing filePath for delete operation');
        }
        await this.deleteFile(operation.filePath);
        break;

      case 'rename':
        if (!operation.originalPath || !operation.newPath) {
          throw new Error('Missing originalPath or newPath for rename operation');
        }
        await this.renameFile(operation.originalPath, operation.newPath);
        break;

      case 'add-dependency':
        if (!operation.package) {
          throw new Error('Missing package for add-dependency operation');
        }
        await this.addDependency(operation.package);
        break;

      case 'remove-dependency':
        if (!operation.package) {
          throw new Error('Missing package for remove-dependency operation');
        }
        await this.removeDependency(operation.package);
        break;

      default:
        throw new Error(`Unknown operation type: ${operation.type}`);
    }
  }

  /**
   * Write file using tools service
   */
  private async writeFile(filePath: string, content: string, sessionId: string): Promise<void> {
    // Ensure directory exists
    const dir = path.dirname(filePath);
    if (dir !== '.') {
      await this.tools.getTools().find(t => t.name === 'list_files')?.execute({ path: dir });
    }

    // Write file
    const writeTool = this.tools.getTools().find(t => t.name === 'write_file');
    if (!writeTool) {
      throw new Error('Write file tool not available');
    }

    await writeTool.execute({
      path: filePath,
      content: content,
      sessionId: sessionId
    });
  }

  /**
   * Delete file using tools service
   */
  private async deleteFile(filePath: string): Promise<void> {
    const deleteTool = this.tools.getTools().find(t => t.name === 'delete_file');
    if (!deleteTool) {
      throw new Error('Delete file tool not available');
    }

    await deleteTool.execute({ path: filePath });
  }

  /**
   * Rename file using tools service
   */
  private async renameFile(originalPath: string, newPath: string): Promise<void> {
    const renameTool = this.tools.getTools().find(t => t.name === 'move_file');
    if (!renameTool) {
      throw new Error('Rename file tool not available');
    }

    await renameTool.execute({
      source: originalPath,
      destination: newPath,
      sessionId: this.generateSessionId()
    });
  }

  /**
   * Add dependency using tools service
   */
  private async addDependency(packageName: string): Promise<void> {
    const addTool = this.tools.getTools().find(t => t.name === 'add_dependency');
    if (!addTool) {
      throw new Error('Add dependency tool not available');
    }

    await addTool.execute({ package: packageName });
  }

  /**
   * Remove dependency using tools service
   */
  private async removeDependency(packageName: string): Promise<void> {
    const removeTool = this.tools.getTools().find(t => t.name === 'remove_dependency');
    if (!removeTool) {
      throw new Error('Remove dependency tool not available');
    }

    await removeTool.execute({ package: packageName });  
  }

  /**
   * Generate a unique session ID
   */
  private generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Parse and execute LLM response in one go
   */
  async parseAndExecute(response: string): Promise<{
    success: ParsedOperation[];
    failed: Array<{ operation: ParsedOperation; error: string }>;
  }> {
    const operations = this.parseResponse(response);
    logger.info(`📝 Parsed ${operations.length} operations from LLM response`);
    
    return await this.executeOperations(operations);
  }
} 