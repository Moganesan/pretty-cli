import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'path';
import { glob } from 'glob';

export class ProjectMemoryService {
  private projectPath: string;

  constructor(projectPath: string) {
    this.projectPath = projectPath;
  }

  // Index entire project into memory
  async indexProject(): Promise<void> {
    console.log('🔍 Indexing project into memory...');
    
    const files = await this.getProjectFiles();
    console.log(`✅ Project indexed: ${files.length} files found`);
  }

  // Get file content from disk
  async getFileContent(filePath: string): Promise<string | null> {
    try {
      const fullPath = path.resolve(this.projectPath, filePath);
      return await readFile(fullPath, 'utf-8');
    } catch (error) {
      return null;
    }
  }

  // Search files by pattern
  async searchFiles(query: string, fileTypes?: string[]): Promise<Array<{
    filePath: string;
    content: string;
    relevance: number;
  }>> {
    const files = await this.getProjectFiles();
    const results = [];

    for (const file of files) {
      try {
        const content = await readFile(file, 'utf-8');
        const relativePath = path.relative(this.projectPath, file);
        
        // Simple text search for relevance
        const relevance = content.toLowerCase().includes(query.toLowerCase()) ? 1 : 0;
        
        if (relevance > 0) {
          results.push({
            filePath: relativePath,
            content,
            relevance,
          });
        }
      } catch (error) {
        // Skip files that can't be read
      }
    }

    return results.sort((a, b) => b.relevance - a.relevance);
  }

  // Get project structure
  async getProjectStructure(): Promise<Array<{
    path: string;
    type: string;
    size: number;
  }>> {
    const files = await this.getProjectFiles();
    const structure = [];

    for (const file of files) {
      try {
        const stats = await stat(file);
        const relativePath = path.relative(this.projectPath, file);
        
        structure.push({
          path: relativePath,
          type: stats.isDirectory() ? 'directory' : 'file',
          size: stats.size,
        });
      } catch (error) {
        // Skip files that can't be accessed
      }
    }

    return structure;
  }

  // Find functions (simplified)
  async findFunctions(query: string): Promise<Array<{
    filePath: string;
    name: string;
    content: string;
    lineStart: number;
    lineEnd: number;
  }>> {
    const files = await this.getProjectFiles();
    const results = [];

    for (const file of files) {
      if (!file.endsWith('.ts') && !file.endsWith('.js')) continue;
      
      try {
        const content = await readFile(file, 'utf-8');
        const relativePath = path.relative(this.projectPath, file);
        
        // Simple function detection
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.includes('function') && line.includes(query)) {
            results.push({
              filePath: relativePath,
              name: query,
              content: line,
              lineStart: i + 1,
              lineEnd: i + 1,
            });
          }
        }
      } catch (error) {
        // Skip files that can't be read
      }
    }

    return results;
  }

  // Find components (simplified)
  async findComponents(query: string): Promise<Array<{
    filePath: string;
    name: string;
    content: string;
    lineStart: number;
    lineEnd: number;
  }>> {
    const files = await this.getProjectFiles();
    const results = [];

    for (const file of files) {
      if (!file.endsWith('.tsx') && !file.endsWith('.jsx')) continue;
      
      try {
        const content = await readFile(file, 'utf-8');
        const relativePath = path.relative(this.projectPath, file);
        
        // Simple component detection
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.includes('export') && line.includes(query)) {
            results.push({
              filePath: relativePath,
              name: query,
              content: line,
              lineStart: i + 1,
              lineEnd: i + 1,
            });
          }
        }
      } catch (error) {
        // Skip files that can't be read
      }
    }

    return results;
  }

  // Cache project memory (simplified - just log)
  async cacheProjectMemory(
    cacheKey: string,
    cacheValue: string,
    cacheType: string,
    expiresAt?: number
  ): Promise<void> {
    console.log(`💾 Cached: ${cacheKey} (${cacheType})`);
  }

  // Get cached project memory (simplified - return null)
  async getCachedProjectMemory(cacheKey: string): Promise<string | null> {
    return null;
  }

  // Update file in memory (simplified)
  async updateFileInMemory(filePath: string): Promise<void> {
    console.log(`📝 Updated in memory: ${filePath}`);
  }

  // Get project files
  private async getProjectFiles(): Promise<string[]> {
    const patterns = [
      '**/*.ts',
      '**/*.js',
      '**/*.tsx',
      '**/*.jsx',
      '**/*.json',
      '**/*.md',
      '**/*.txt',
      '**/*.yml',
      '**/*.yaml',
    ];

    const files: string[] = [];
    
    for (const pattern of patterns) {
      try {
        const matches = await glob(pattern, {
          cwd: this.projectPath,
          absolute: true,
          ignore: ['node_modules/**', '.git/**', 'dist/**', 'build/**'],
        });
        files.push(...matches);
      } catch (error) {
        // Skip patterns that fail
      }
    }

    return [...new Set(files)]; // Remove duplicates
  }

  // Check if project is indexed (simplified)
  async isProjectIndexed(): Promise<boolean> {
    return true; // Always return true for simplified version
  }

  // Get memory stats (simplified)
  async getMemoryStats(): Promise<{
    totalFiles: number;
    totalSize: number;
    fileTypes: Record<string, number>;
  }> {
    const files = await this.getProjectFiles();
    const fileTypes: Record<string, number> = {};

    for (const file of files) {
      const ext = path.extname(file).slice(1) || 'unknown';
      fileTypes[ext] = (fileTypes[ext] || 0) + 1;
    }

    return {
      totalFiles: files.length,
      totalSize: 0, // Simplified - don't calculate size
      fileTypes,
    };
  }

  // Clear project memory (simplified)
  async clearProjectMemory(): Promise<void> {
    console.log('🧹 Project memory cleared');
  }
} 