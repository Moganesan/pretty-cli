import {
  readFile,
  writeFile,
  stat,
  readdir,
  mkdir,
  rename,
  unlink,
  rm,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { glob } from "glob";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";
import { Tool, ToolResult } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import fetch from "node-fetch";
import { tools as toolDefinitions } from "./prompts/tools.js";

const execAsync = promisify(exec);

export class ToolsService {
  private workingDir: string;

  constructor(workingDir: string) {
    this.workingDir = workingDir;
  }

  /**
   * 🚀 EFFICIENT SEARCH TEXT NORMALIZATION
   * One-pass normalization with dynamic pattern matching
   */
  private normalizeSearchText(searchText: string, fileContent: string): { 
    normalizedSearch: string; 
    exactMatch: boolean;
  } {
    // Quick exact match first
    if (fileContent.includes(searchText)) {
      return { normalizedSearch: searchText, exactMatch: true };
    }

    // 🎯 SINGLE-PASS NORMALIZATION - Apply all transformations at once
    const normalized = searchText
      // Remove wrapping quotes (JSON contamination)
      .replace(/^["'](.*)["']$/g, '$1')
      
      // Fix over-escaped characters (handles all escape levels dynamically)
      .replace(/\\{2,}(['"])/g, '$1')  // \\\\' -> ', \\\\" -> "
      
      // Normalize all quote types to standard
      .replace(/[""''`]/g, (match) => {
        return ['"', '"'].includes(match) ? '"' : "'";
      })
      
      // HTML entities to characters
      .replace(/&(quot|#39|apos|amp|lt|gt);/g, (match, entity) => {
        const entities: Record<string, string> = {
          'quot': '"', '#39': "'", 'apos': "'", 
          'amp': '&', 'lt': '<', 'gt': '>'
        };
        return entities[entity] || match;
      })
      
      // Code escapes to actual characters  
      .replace(/\\([ntr])/g, (match, char) => {
        return char === 'n' ? '\n' : char === 't' ? '\t' : '\r';
      })
      
      // Normalize whitespace
      .replace(/\s+/g, ' ').trim()
      
      // Unicode normalization
      .normalize('NFC');

    // Try normalized version
    if (fileContent.includes(normalized)) {
      return { normalizedSearch: normalized, exactMatch: true };
    }

    // 🎯 SMART FUZZY MATCHING - Find similar text efficiently
    const bestMatch = this.findBestMatch(normalized, fileContent);
    return bestMatch 
      ? { normalizedSearch: bestMatch, exactMatch: true }
      : { normalizedSearch: normalized, exactMatch: false };
  }

  /**
   * 🎯 EFFICIENT FUZZY MATCHING 
   * Uses substring matching and word overlap instead of expensive Levenshtein
   */
  private findBestMatch(searchText: string, fileContent: string): string | null {
    const searchWords = searchText.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    if (searchWords.length === 0) return null;

    let bestMatch: string | null = null;
    let bestScore = 0;
    
    // Split into lines and check each for word overlap
    const lines = fileContent.split('\n');
    
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.length < searchText.length * 0.5) continue; // Skip very short lines
      
      const lineWords = trimmedLine.toLowerCase().split(/\s+/);
      
      // Calculate word overlap score (much faster than Levenshtein)
      let matchedWords = 0;
      for (const word of searchWords) {
        if (lineWords.some(lineWord => lineWord.includes(word) || word.includes(lineWord))) {
          matchedWords++;
        }
      }
      
      const score = matchedWords / searchWords.length;
      
      // Also boost score for character similarity (simple approach)
      const charSimilarity = this.fastSimilarity(searchText.toLowerCase(), trimmedLine.toLowerCase());
      const finalScore = (score * 0.7) + (charSimilarity * 0.3);
      
      if (finalScore > bestScore && finalScore > 0.6) { // 60% threshold
        bestMatch = trimmedLine;
        bestScore = finalScore;
      }
    }
    
    return bestMatch;
  }

  /**
   * ⚡ FAST SIMILARITY CHECK
   * Much faster than Levenshtein - uses longest common substring ratio
   */
  private fastSimilarity(str1: string, str2: string): number {
    if (str1 === str2) return 1;
    if (str1.length === 0 || str2.length === 0) return 0;
    
    // Find longest common substring length
    let maxLength = 0;
    for (let i = 0; i < str1.length; i++) {
      for (let j = 0; j < str2.length; j++) {
        let length = 0;
        while (
          i + length < str1.length && 
          j + length < str2.length && 
          str1[i + length] === str2[j + length]
        ) {
          length++;
        }
        maxLength = Math.max(maxLength, length);
      }
    }
    
    return (maxLength * 2) / (str1.length + str2.length);
  }

  /**
   * 🎯 INTELLIGENT PATTERN MATCHING
   * Handles path patterns, glob patterns, and regex patterns intelligently
   */
  private matchesPattern(filePath: string, pattern: string, isInclude: boolean): boolean {
    // Normalize the pattern and file path
    const normalizedPattern = pattern.replace(/^\/+|\/+$/g, ''); // Remove leading/trailing slashes
    const normalizedPath = filePath.replace(/\\/g, '/'); // Normalize backslashes to forward slashes
    
    // 🎯 PATH PATTERN DETECTION - Simple directory/file matching
    if (!pattern.includes('*') && !pattern.includes('?') && !pattern.includes('[')) {
      // Simple path pattern like "src" or "node_modules"
      if (isInclude) {
        // Include: file should be IN this directory
        return normalizedPath.includes(normalizedPattern) || 
               normalizedPath.startsWith(normalizedPattern + '/') ||
               normalizedPattern === '' || // Empty pattern includes all
               normalizedPath === normalizedPattern;
      } else {
        // Exclude: file should NOT be in this directory  
        return normalizedPath.includes(normalizedPattern) ||
               normalizedPath.startsWith(normalizedPattern + '/');
      }
    }
    
    // 🎯 GLOB PATTERN CONVERSION - Convert to regex intelligently
    const globToRegex = (glob: string): RegExp => {
      let regexPattern = glob
        .replace(/\./g, '\\.')     // Escape literal dots
        .replace(/\*\*/g, '§§§')   // Temporarily replace ** with placeholder
        .replace(/\*/g, '[^/]*')   // * matches anything except path separators
        .replace(/§§§/g, '.*')     // ** matches anything including path separators
        .replace(/\?/g, '[^/]')    // ? matches single character except path separator
        .replace(/\//g, '[/\\\\]'); // Handle both forward and back slashes
      
      // Don't anchor to end unless pattern explicitly ends with $
      if (!glob.endsWith('$')) {
        // For include patterns, allow matching anywhere in the path
        // For exclude patterns, also allow matching anywhere
        regexPattern = '.*' + regexPattern;
      }
      
      return new RegExp(regexPattern, 'i'); // Case insensitive
    };
    
    try {
      const regex = globToRegex(normalizedPattern);
      return regex.test(normalizedPath);
    } catch {
      // Fallback to simple substring matching if regex fails
      return normalizedPath.includes(normalizedPattern);
    }
  }

  // Security utility: Get safe resolved path within working directory
  private getSafePath(filePath: string): string | null {
    // Handle absolute paths by stripping leading slash
    const normalizedPath = filePath.startsWith('/') ? filePath.slice(1) : filePath;
    const resolvedPath = path.resolve(this.workingDir, normalizedPath);
    if (!resolvedPath.startsWith(this.workingDir)) {
      return null;
    }
    return resolvedPath;
  }

  private getToolExecutor(toolName: string): (params: any) => Promise<ToolResult> {
    const executors: Record<string, (params: any) => Promise<ToolResult>> = {
      "pretty-view": this.readFile.bind(this),
      "pretty-write": this.writeFile.bind(this),
      "pretty-rename": this.moveFile.bind(this),
      "pretty-search-files": this.searchFiles.bind(this),
      "pretty-line-replace": this.replaceLines.bind(this),
      "pretty-delete": this.deleteFile.bind(this),
      "pretty-delete-directory": this.deleteDirectory.bind(this),
      "pretty-check-file": this.checkFileExists.bind(this),
      "pretty-add-dependency": this.addDependency.bind(this),
      "pretty-remove-dependency": this.removeDependency.bind(this),
      "pretty-get-image": this.getImage.bind(this),
      "pretty-run-command": this.runCommand.bind(this),
      "pretty-list-directory": this.listFiles.bind(this),
      "pretty-check-build": this.checkBuild.bind(this),
    };
    
    return executors[toolName] || (() => Promise.resolve({ content: `Tool ${toolName} not implemented` }));
  }

  getTools(): Tool[] {
    return toolDefinitions.map(definition => ({
      name: definition.name,
      description: definition.description,
      parameters: definition.input_schema,
      execute: this.getToolExecutor(definition.name),
    }));
  }

  async readFile(params: {
    file_path: string;
    lines?: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const filePath = params.file_path;
      if (!filePath) {
        return {
          content: `Error: No file path provided`,
        };
      }

      // Security check: Validate path is within working directory
      const safePath = this.getSafePath(filePath);
      if (!safePath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      if (!existsSync(safePath)) {
        return {
          content: `File not found: ${filePath}`,
        };
      }

      const stats = await stat(safePath);
      if (!stats.isFile()) {
        return {
          content: `Path is not a file: ${filePath}`,
        };
      }

      const content = await readFile(safePath, "utf-8");
      return {
        content: `File: ${filePath}\n\n${content}`,
      };
    } catch (error) {
      try {
        const filePath = params.file_path || "unknown";
        ErrorUtils.handleFileSystemError(error, filePath);
      } catch (domError: any) {
        return {
          content: `Error reading file: ${domError.message}`,
        };
      }
      return {
        content: `Error reading file: ${error}`,
      };
    }
  }

  async checkFileExists(params: {
    file_path: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const filePath = this.getSafePath(params.file_path);
      if (!filePath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }
      
      if (existsSync(filePath)) {
        const stats = await stat(filePath);
        const content = await readFile(filePath, "utf-8");
        return {
          content: `File exists: ${params.file_path}\nSize: ${stats.size} bytes\nLast modified: ${stats.mtime}\n\nContent:\n${content}`,
        };
      } else {
        return {
          content: `File does not exist: ${params.file_path}`,
        };
      }
    } catch (error) {
      return {
        content: `Error checking file: ${error}`,
      };
    }
  }

  async writeFile(params: {
    file_path: string;
    content: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const filePath = params.file_path;
      if (!filePath) {
        return {
          content: `Error: No file path provided`,
        };
      }

      // Security check: Validate path is within working directory
      const safePath = this.getSafePath(filePath);
      if (!safePath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      const dir = path.dirname(safePath);

      // Ensure directory exists
      await mkdir(dir, { recursive: true });

      // Check if file already exists
      const fileExists = existsSync(safePath);
      
      // Write new content
      await writeFile(safePath, params.content, "utf-8");
      
      if (fileExists) {
        return {
          content: `File updated successfully: ${filePath} (existing file was overwritten)`,
        };
      } else {
        return {
          content: `File created successfully: ${filePath}`,
        };
      }
    } catch (error) {
      try {
        const filePath = params.file_path || "unknown";
        ErrorUtils.handleFileSystemError(error, filePath);
      } catch (domError: any) {
        return {
          content: `Error writing file: ${domError.message}`,
        };
      }
      return {
        content: `Error writing file: ${error}`,
      };
    }
  }

  async moveFile(params: {
    original_file_path: string;
    new_file_path: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const source = params.original_file_path;
      const destination = params.new_file_path;
      
      if (!source || !destination) {
        return {
          content: `Error: Both source and destination paths are required`,
        };
      }

      // Security check: Validate paths are within working directory
      const sourcePath = this.getSafePath(source);
      const destPath = this.getSafePath(destination);
      
      if (!sourcePath || !destPath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      // Check if source file exists
      if (!existsSync(sourcePath)) {
        return {
          content: `Source file not found: ${source}`,
        };
      }

      // Check if source is actually a file
      const sourceStats = await stat(sourcePath);
      if (!sourceStats.isFile()) {
        return {
          content: `Source is not a file: ${source}`,
        };
      }

      // Ensure destination directory exists
      const destDir = path.dirname(destPath);
      await mkdir(destDir, { recursive: true });

      // Move the file using native fs.rename
      await rename(sourcePath, destPath);

      return {
        content: `File moved successfully from ${source} to ${destination}`,
      };
    } catch (error) {
      try {
        const source = params.original_file_path || "unknown";
        ErrorUtils.handleFileSystemError(error, source);
      } catch (domError: any) {
        return {
          content: `Error moving file: ${domError.message}`,
        };
      }
      return {
        content: `Error moving file: ${error}`,
      };
    }
  }

  async listFiles(params: {
    path: string;
    pattern?: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const dirPath = this.getSafePath(params.path);
      if (!dirPath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      if (!existsSync(dirPath)) {
        return {
          content: `Directory not found: ${params.path}`,
        };
      }

      const stats = await stat(dirPath);
      if (!stats.isDirectory()) {
        return {
          content: `Path is not a directory: ${params.path}`,
        };
      }

      let files: string[];
      if (params.pattern) {
        const pattern = path.join(dirPath, params.pattern);
        files = await glob(pattern, { nodir: true });
      } else {
        files = await readdir(dirPath);
        files = files.filter((file) => !file.startsWith("."));
      }

      const fileList = files
        .map((file) => {
          const fullPath = path.join(dirPath, file);
          const relativePath = path.relative(this.workingDir, fullPath);
          return relativePath;
        })
        .join("\n");

      return {
        content: `Files in ${params.path}:\n${fileList}`,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          content: `Error listing files: ${domError.message}`,
        };
      }
      return {
        content: `Error listing files: ${error}`,
      };
    }
  }

  async searchFiles(params: {
    query: string;
    include_pattern?: string;
    exclude_pattern?: string;
    case_sensitive?: boolean;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const searchDir = this.workingDir;
      const pattern = params.query;
      
      if (!pattern) {
        return {
          content: "Error: No search pattern provided",
        };
      }

      const resultFiles: string[] = [];
      const resultDetails: Array<{ file: string; line?: number; context?: string }> = [];

      // Recursive function to search directories
      const searchDirectory = async (dirPath: string): Promise<void> => {
        try {
          const entries = await readdir(dirPath, { withFileTypes: true });

          for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);

            if (entry.isDirectory()) {
              // Skip node_modules and .git directories for performance
              if (
                entry.name === "node_modules" ||
                entry.name === ".git" ||
                entry.name === "dist" ||
                entry.name === ".pretty-cli"
              ) {
                continue;
              }
              await searchDirectory(fullPath); // Recurse into subdirectories
            } else {
              // Check all files (no extension filtering)
              {
                let shouldInclude = false;
                const matchDetails: { line?: number; context?: string } = {};

                // Check include/exclude patterns
                const relativePath = path.relative(this.workingDir, fullPath);
                
                // 🎯 SMART PATTERN MATCHING - Handle both glob and path patterns
                if (params.include_pattern) {
                  if (!this.matchesPattern(relativePath, params.include_pattern, true)) {
                    continue;
                  }
                }
                
                if (params.exclude_pattern) {
                  if (this.matchesPattern(relativePath, params.exclude_pattern, false)) {
                    continue;
                  }
                }

                // Detect if pattern looks like regex (contains |, ^, $, [], etc.)
                const isRegexPattern = /[|^$[\]\\(){}*+?]/.test(pattern);

                // Always search content for text patterns (more useful for AI)
                try {
                  const content = await readFile(fullPath, "utf-8");
                  let matchFound = false;
                  let matchContext = "";
                  let matchLineNumber = 0;
                  
                  if (isRegexPattern) {
                    // Use regex matching
                    try {
                      const flags = params.case_sensitive ? 'g' : 'gi';
                      const regex = new RegExp(pattern, flags);
                      const match = content.match(regex);
                      
                      if (match) {
                        matchFound = true;
                        
                        // Find line number and context for first match
                        const lines = content.split('\n');
                        for (let i = 0; i < lines.length; i++) {
                          if (regex.test(lines[i])) {
                            matchLineNumber = i + 1;
                            matchContext = lines[i].trim();
                            break;
                          }
                        }
                      }
                    } catch {
                      // If regex is invalid, fall back to string search
                      const searchPattern = params.case_sensitive ? pattern : pattern.toLowerCase();
                      const searchContent = params.case_sensitive ? content : content.toLowerCase();
                      matchFound = searchContent.includes(searchPattern);
                      
                      if (matchFound) {
                        const lines = content.split('\n');
                        for (let i = 0; i < lines.length; i++) {
                          const line = params.case_sensitive ? lines[i] : lines[i].toLowerCase();
                          if (line.includes(searchPattern)) {
                            matchLineNumber = i + 1;
                            matchContext = lines[i].trim();
                            break;
                          }
                        }
                      }
                    }
                  } else {
                    // Use simple string matching
                    const searchPattern = params.case_sensitive ? pattern : pattern.toLowerCase();
                    const searchContent = params.case_sensitive ? content : content.toLowerCase();
                    matchFound = searchContent.includes(searchPattern);
                    
                    if (matchFound) {
                      const lines = content.split('\n');
                      for (let i = 0; i < lines.length; i++) {
                        const line = params.case_sensitive ? lines[i] : lines[i].toLowerCase();
                        if (line.includes(searchPattern)) {
                          matchLineNumber = i + 1;
                          matchContext = lines[i].trim();
                          break;
                        }
                      }
                    }
                  }
                  
                  if (matchFound) {
                    shouldInclude = true;
                    matchDetails.line = matchLineNumber;
                    matchDetails.context = matchContext;
                  }
                } catch {
                  // Skip files that can't be read (binary files, etc.)
                  continue;
                }

                // Also check filename for broader search
                const fileName = params.case_sensitive ? entry.name : entry.name.toLowerCase();
                
                // Apply same regex/string logic to filename
                if (isRegexPattern) {
                  try {
                    const flags = params.case_sensitive ? '' : 'i';
                    const regex = new RegExp(pattern, flags);
                    if (regex.test(entry.name)) {
                      shouldInclude = true;
                    }
                  } catch {
                    // Fall back to string search
                    const searchPattern = params.case_sensitive ? pattern : pattern.toLowerCase();
                    if (fileName.includes(searchPattern)) {
                      shouldInclude = true;
                    }
                  }
                } else {
                  const searchPattern = params.case_sensitive ? pattern : pattern.toLowerCase();
                  if (fileName.includes(searchPattern)) {
                    shouldInclude = true;
                  }
                }

                if (shouldInclude) {
                  resultFiles.push(relativePath);
                  resultDetails.push({ file: relativePath, ...matchDetails });
                }
              }
            }
          }
        } catch {
          // Skip directories that can't be read
          // Silently skip directories that can't be read
        }
      };

      await searchDirectory(searchDir);

      // Sort results for consistent output
      resultFiles.sort();

      // Build detailed result
      let resultContent = `Found ${resultFiles.length} files matching "${pattern}":\n\n`;
      
      for (const detail of resultDetails) {
        resultContent += `📁 ${detail.file}`;
        if (detail.line) {
          resultContent += ` (line ${detail.line})`;
        }
        if (detail.context) {
          resultContent += `\n   Context: "${detail.context}"`;
        }
        resultContent += '\n\n';
      }

      if (resultFiles.length === 0) {
        resultContent += `No files found containing "${pattern}". Try:\n`;
        resultContent += `- Different case (e.g., "emma" vs "Emma")\n`;
        resultContent += `- Partial matches (e.g., "Emma" vs "Emma Rodriguez")\n`;
        resultContent += `- Broader search terms\n`;
      }

      return {
        content: resultContent,
      };
    } catch (error) {
      return {
        content: `Error searching files: ${error}`,
      };
    }
  }

  async runCommand(params: {
    command: string;
    cwd?: string;
    toolCallId?: string;
    retry_until_success?: boolean;
  }): Promise<ToolResult> {
    try {
      const workingDir = params.cwd
        ? path.resolve(this.workingDir, params.cwd)
        : this.workingDir;

      const { stdout, stderr } = await execAsync(params.command, {
        cwd: workingDir,
        timeout: 30000, // 30 second timeout
      });

      let output = "";
      if (stdout) output += stdout;
      if (stderr) output += `\nSTDERR:\n${stderr}`;

      // Check if there's stderr output (potential warnings or errors)
      if (stderr && stderr.trim()) {
        return {
          content: `⚠️  Command executed with warnings/errors: ${params.command}\n\nSTDOUT:\n${stdout || '(no output)'}\n\nSTDERR:\n${stderr}\n\n⚠️  Please review the errors above and fix any issues.`,
        };
      }

      return {
        content: `✅ Command executed successfully: ${params.command}\n\n${output}`,
      };
    } catch (error: any) {
      // Enhanced error handling with detailed information
      let errorMessage = `❌ Command failed: ${params.command}\n\n`;
      
      if (error.code) {
        errorMessage += `Exit Code: ${error.code}\n`;
      }
      
      if (error.signal) {
        errorMessage += `Signal: ${error.signal}\n`;
      }
      
      if (error.stdout) {
        errorMessage += `STDOUT:\n${error.stdout}\n`;
      }
      
      if (error.stderr) {
        errorMessage += `STDERR:\n${error.stderr}\n`;
      }
      
      if (error.message) {
        errorMessage += `Error Message: ${error.message}\n`;
      }
      
      // Add specific guidance based on common error types
      if (error.code === 1) {
        errorMessage += `\n💡 This is a build/compilation error. Please:\n`;
        errorMessage += `1. Check for syntax errors in the code\n`;
        errorMessage += `2. Verify all imports are correct\n`;
        errorMessage += `3. Ensure all required dependencies are installed\n`;
        errorMessage += `4. Fix any TypeScript type errors\n`;
      } else if (error.code === 127) {
        errorMessage += `\n💡 Command not found. Please:\n`;
        errorMessage += `1. Check if the command is installed\n`;
        errorMessage += `2. Verify the command name is correct\n`;
        errorMessage += `3. Ensure the command is in the PATH\n`;
      } else if (error.signal === 'SIGTERM' || error.signal === 'SIGKILL') {
        errorMessage += `\n💡 Command timed out or was killed. Please:\n`;
        errorMessage += `1. Check if the command is hanging\n`;
        errorMessage += `2. Try running a simpler version of the command\n`;
        errorMessage += `3. Check system resources\n`;
      }
      
      // If retry_until_success is enabled, provide specific guidance for LLM to fix and retry
      if (params.retry_until_success) {
        errorMessage += `\n🔄 **RETRY INSTRUCTIONS FOR LLM**:\n`;
        errorMessage += `This command failed. Please:\n`;
        errorMessage += `1. **Analyze the error details** above\n`;
        errorMessage += `2. **Identify the root cause** (missing files, syntax errors, etc.)\n`;
        errorMessage += `3. **Fix the issues** using appropriate tools\n`;
        errorMessage += `4. **Re-run this command** with the same parameters\n`;
        errorMessage += `5. **Continue until success** - don't stop on first failure\n`;
        errorMessage += `\n💡 **Common fixes to try**:\n`;
        errorMessage += `- Create missing component files\n`;
        errorMessage += `- Fix import paths and statements\n`;
        errorMessage += `- Add missing dependencies\n`;
        errorMessage += `- Fix TypeScript type errors\n`;
        errorMessage += `- Resolve syntax errors\n`;
      } else {
        errorMessage += `\n🔄 Please fix the issues and try again.`;
      }
      
      return {
        content: errorMessage,
      };
    }
  }

  async checkBuild(params: {
    build_type: string;
    toolCallId?: string;
    retry_until_success?: boolean;
  }): Promise<ToolResult> {
    try {
      let command: string;
      let description: string;

      switch (params.build_type) {
        case "build":
          command = "npm run build";
          description = "Full build check";
          break;
        case "type-check":
          command = "npx tsc --noEmit";
          description = "TypeScript type checking";
          break;
        case "dev":
          command = "npm run dev";
          description = "Development server check";
          break;
        default:
          return {
            content: `❌ Invalid build type: ${params.build_type}. Valid options are: build, type-check, dev`,
          };
      }

      const { stdout, stderr } = await execAsync(command, {
        cwd: this.workingDir,
        timeout: 60000, // 60 second timeout for build commands
      });

      let output = "";
      if (stdout) output += stdout;
      if (stderr) output += `\nSTDERR:\n${stderr}`;

      // Check if there are any errors
      if (stderr && stderr.trim()) {
        return {
          content: `⚠️  ${description} completed with warnings/errors:\n\n${output}\n\n⚠️  Please review and fix the issues above.`,
        };
      }

      return {
        content: `✅ ${description} completed successfully!\n\n${output}`,
      };
    } catch (error: any) {
      let errorMessage = `❌ ${params.build_type} check failed!\n\n`;
      
      if (error.code) {
        errorMessage += `Exit Code: ${error.code}\n`;
      }
      
      if (error.stdout) {
        errorMessage += `STDOUT:\n${error.stdout}\n`;
      }
      
      if (error.stderr) {
        errorMessage += `STDERR:\n${error.stderr}\n`;
      }
      
      if (error.message) {
        errorMessage += `Error Message: ${error.message}\n`;
      }
      
      // Add specific guidance for build errors
      errorMessage += `\n💡 Build Error Resolution Steps:\n`;
      errorMessage += `1. **Analyze the error output** above for specific issues\n`;
      errorMessage += `2. **Fix syntax errors** in the code\n`;
      errorMessage += `3. **Check import statements** for missing files\n`;
      errorMessage += `4. **Verify TypeScript types** are correct\n`;
      errorMessage += `5. **Ensure all dependencies** are installed\n`;
      errorMessage += `6. **Re-run the build check** after fixing issues\n`;
      
      // If retry_until_success is enabled, provide specific guidance for LLM to fix and retry
      if (params.retry_until_success) {
        errorMessage += `\n🔄 **RETRY INSTRUCTIONS FOR LLM**:\n`;
        errorMessage += `This build check failed. Please:\n`;
        errorMessage += `1. **Analyze the error details** above\n`;
        errorMessage += `2. **Identify the root cause** (missing files, syntax errors, etc.)\n`;
        errorMessage += `3. **Fix the issues** using appropriate tools\n`;
        errorMessage += `4. **Re-run this build check** with the same parameters\n`;
        errorMessage += `5. **Continue until success** - don't stop on first failure\n`;
        errorMessage += `\n💡 **Common build fixes to try**:\n`;
        errorMessage += `- Create missing component files\n`;
        errorMessage += `- Fix import paths and statements\n`;
        errorMessage += `- Add missing dependencies\n`;
        errorMessage += `- Fix TypeScript type errors\n`;
        errorMessage += `- Resolve syntax errors\n`;
        errorMessage += `- Check tsconfig.json configuration\n`;
      }
      
      return {
        content: errorMessage,
      };
    }
  }

  async getContextFiles(contextPaths: string[]): Promise<
    {
      path: string;
      content: string;
      type: "config" | "code" | "documentation";
    }[]
  > {
    const contextFiles: {
      path: string;
      content: string;
      type: "config" | "code" | "documentation";
    }[] = [];

    for (const contextPath of contextPaths) {
      try {
        const fullPath = path.resolve(this.workingDir, contextPath);

        if (existsSync(fullPath)) {
          const stats = await stat(fullPath);

          if (stats.isFile()) {
            const content = await readFile(fullPath, "utf-8");
            const type = this.getFileType(contextPath);
            contextFiles.push({ path: contextPath, content, type });
          } else if (stats.isDirectory()) {
            // If it's a directory, read all files in it
            const files = await glob(path.join(fullPath, "**/*"), {
              nodir: true,
            });
            for (const file of files) {
              const relativePath = path.relative(this.workingDir, file);
              const content = await readFile(file, "utf-8");
              const type = this.getFileType(relativePath);
              contextFiles.push({ path: relativePath, content, type });
            }
          }
        }
      } catch (error) {
        console.warn(
          `Warning: Could not read context file ${contextPath}:`,
          error
        );
        // Add a note about missing files to help the AI understand the project structure
        if (contextPath.includes("spec.md")) {
          console.log(
            `ℹ️  Note: ${contextPath} not found. This project may not be using the UI component specification pattern.`
          );
        }
      }
    }

    return contextFiles;
  }

  private getFileType(filePath: string): "config" | "code" | "documentation" {
    const ext = path.extname(filePath).toLowerCase();
    const fileName = path.basename(filePath).toLowerCase();

    if (
      fileName.includes("config") ||
      fileName.includes("package") ||
      ext === ".json" ||
      ext === ".yaml" ||
      ext === ".yml"
    ) {
      return "config";
    }

    if (
      fileName.includes("readme") ||
      fileName.includes("docs") ||
      ext === ".md"
    ) {
      return "documentation";
    }

    return "code";
  }

  async getImage(params: {
    query: string;
    count?: number;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const query = encodeURIComponent(params.query);
      const count = params.count || 3;
      const limit = Math.min(Math.max(count, 1), 10); // Ensure count is between 1-10

      // Using Unsplash API (free tier)
      const response = await fetch(
        `https://api.unsplash.com/search/photos?query=${query}&per_page=${limit}&client_id=tZblEtS4ktLzQw6NoaMYnWL5RWPbiQynRRd3GsYxKr0`
      );

      if (!response.ok) {
        return { 
          content: `Error fetching images: ${response.status} ${response.statusText}` 
        };
      }

      const data = (await response.json()) as any;
      const images = data.results || [];

      if (images.length === 0) {
        return { 
          content: `No images found for query: "${params.query}"` 
        };
      }

      const imageResults = images.map((image: any, index: number) => {
        return {
          id: image.id,
          url: image.urls.regular,
          thumb: image.urls.thumb,
          alt: image.alt_description || `Image ${index + 1}`,
          photographer: image.user?.name || "Unknown",
          download: image.links?.download || image.urls.regular,
        };
      });

      const resultText = `Found ${imageResults.length} images for "${params.query}":\n\n${imageResults
        .map(
          (img: any, i: number) =>
            `${i + 1}. ${img.alt}\n   URL: ${img.url}\n   Photographer: ${img.photographer}\n   Download: ${img.download}\n`
        )
        .join("\n")}`;

      return {
        content: resultText,
      };
    } catch (error: any) {
      return {
        content: `Error fetching images: ${error.message}`,
      };
    }
  }

  async deleteFile(params: {
    file_path: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const filePath = this.getSafePath(params.file_path);
      if (!filePath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      if (!existsSync(filePath)) {
        return {
          content: `File not found: ${params.file_path}`,
        };
      }

      // Check if it's actually a file (not a directory)
      const fileStats = await stat(filePath);
      if (!fileStats.isFile()) {
        return {
          content: `Cannot delete: ${params.file_path} is not a file`,
        };
      }

      // Additional safety check: Prevent deletion of critical files
      const fileName = path.basename(filePath);
      const criticalFiles = [
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        ".gitignore",
      ];
      if (criticalFiles.includes(fileName)) {
        return {
          content: `Safety error: Cannot delete critical file: ${fileName}`,
        };
      }

      await unlink(filePath);
      return {
        content: `File deleted successfully: ${params.file_path}`,
      };
    } catch (error) {
      return {
        content: `Error deleting file: ${error}`,
      };
    }
  }

  async deleteDirectory(params: {
    directory_path: string;
    force?: boolean;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const force = params.force !== false; // Default to true
      
      // Security check: Validate path is within working directory
      const dirPath = this.getSafePath(params.directory_path);
      if (!dirPath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      if (!existsSync(dirPath)) {
        return {
          content: `Directory not found: ${params.directory_path}`,
        };
      }

      // Check if it's actually a directory
      const dirStats = await stat(dirPath);
      if (!dirStats.isDirectory()) {
        return {
          content: `Cannot delete: ${params.directory_path} is not a directory`,
        };
      }

      // Additional safety check: Prevent deletion of critical directories
      const dirName = path.basename(dirPath);
      const criticalDirs = [
        "node_modules",
        ".git",
        "src",
        ".pretty-cli",
      ];
      
      // Also prevent deletion of the working directory itself
      if (dirPath === this.workingDir) {
        return {
          content: `Safety error: Cannot delete the project root directory`,
        };
      }
      
      if (criticalDirs.includes(dirName)) {
        return {
          content: `Safety error: Cannot delete critical directory: ${dirName}. This could break your project.`,
        };
      }

      // Use Node.js fs.rm with recursive option for directories
      await rm(dirPath, { recursive: true, force });
      
      return {
        content: `Directory deleted successfully: ${params.directory_path}`,
      };
    } catch (error: any) {
      return {
        content: `Error deleting directory: ${error.message || error}`,
      };
    }
  }

  async addDependency(params: {
    package: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const result = await execAsync(`npm install ${params.package}`, {
        cwd: this.workingDir,
      });

      return {
        content: `Dependency added successfully: ${params.package}\n${result.stdout}`,
      };
    } catch (error: any) {
      return {
        content: `Error adding dependency: ${error.message}`,
      };
    }
  }

  async removeDependency(params: {
    package: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const result = await execAsync(`npm uninstall ${params.package}`, {
        cwd: this.workingDir,
      });

      return {
        content: `Dependency removed successfully: ${params.package}\n${result.stdout}`,
      };
    } catch (error: any) {
      return {
        content: `Error removing dependency: ${error.message}`,
      };
    }
  }

  async replaceLines(params: {
    file_path: string;
    search: string;
    replace: string;
    first_replaced_line?: number;
    last_replaced_line?: number;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const filePath = this.getSafePath(params.file_path);
      if (!filePath) {
        return {
          content: `Security error: Path outside working directory not allowed`,
        };
      }

      if (!existsSync(filePath)) {
        return {
          content: `File not found: ${params.file_path}`,
        };
      }

      const content = await readFile(filePath, "utf-8");
      const lines = content.split("\n");

      let newContent: string;

      // If search text is provided, use text-based replacement
      if (params.search && params.search.trim()) {
        const { normalizedSearch, exactMatch } = this.normalizeSearchText(params.search, content);
        
        if (!exactMatch) {
          return {
            content: `Search text not found in file: "${params.search}". ${normalizedSearch !== params.search ? `Tried normalized: "${normalizedSearch}". ` : ''}File content:\n\n${content}`,
          };
        }

        // Replace using the normalized search text
        newContent = content.replace(normalizedSearch, params.replace);
      } 
      // If line numbers are provided, use line-based replacement
      else if (params.first_replaced_line && params.last_replaced_line) {
        const newLines = lines.map((line, index) => {
          const lineNumber = index + 1;
          if (
            lineNumber >= params.first_replaced_line! &&
            lineNumber <= params.last_replaced_line!
          ) {
            return params.replace;
          }
          return line;
        });
        newContent = newLines.join("\n");
      } 
      // If neither search nor line numbers provided, return error
      else {
        return {
          content: `Error: Either 'search' text or 'first_replaced_line' and 'last_replaced_line' must be provided`,
        };
      }

      await writeFile(filePath, newContent, "utf-8");

      if (params.search) {
        return {
          content: `Text replacement successful in ${params.file_path}. Replaced "${params.search}" with new content.`,
        };
      } else {
        return {
          content: `Lines ${params.first_replaced_line}-${params.last_replaced_line} replaced successfully in ${params.file_path}`,
        };
      }
    } catch (error) {
      return {
        content: `Error replacing lines: ${error}`,
      };
    }
  }
}
