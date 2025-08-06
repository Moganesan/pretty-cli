import {
  readFile,
  writeFile,
  stat,
  readdir,
  mkdir,
  rename,
  unlink,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { glob } from "glob";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";
import { Tool, ToolResult } from "../types/index.js";
import { ErrorUtils } from "../utils/errors.js";
import fetch from "node-fetch";

const execAsync = promisify(exec);

export class ToolsService {
  private workingDir: string;

  constructor(workingDir: string) {
    this.workingDir = workingDir;
  }

  // Security utility: Validate that a path is within the working directory
  private validatePath(filePath: string): boolean {
    const resolvedPath = path.resolve(this.workingDir, filePath);
    return resolvedPath.startsWith(this.workingDir);
  }

  // Security utility: Get safe resolved path within working directory
  private getSafePath(filePath: string): string | null {
    const resolvedPath = path.resolve(this.workingDir, filePath);
    if (!resolvedPath.startsWith(this.workingDir)) {
      return null;
    }
    return resolvedPath;
  }

  getTools(): Tool[] {
    return [
      {
        name: "read_file",
        description: "Read the contents of a file",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Path to the file to read",
            },
          },
          required: ["path"],
        },
        execute: this.readFile.bind(this),
      },
      {
        name: "write_file",
        description: "Write or update a file",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Path to the file to write",
            },
            content: {
              type: "string",
              description: "Content to write to the file",
            },
            sessionId: {
              type: "string",
              description: "Session ID for tracking changes",
            },
          },
          required: ["path", "content", "sessionId"],
        },
        execute: this.writeFile.bind(this),
      },
      {
        name: "move_file",
        description: "Move a file from one location to another",
        parameters: {
          type: "object",
          properties: {
            source: {
              type: "string",
              description: "Source file path",
            },
            destination: {
              type: "string",
              description: "Destination file path",
            },
            sessionId: {
              type: "string",
              description: "Session ID for tracking changes",
            },
          },
          required: ["source", "destination", "sessionId"],
        },
        execute: this.moveFile.bind(this),
      },
      {
        name: "list_files",
        description: "List files in a directory",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Path to the directory to list",
            },
            pattern: {
              type: "string",
              description: "File pattern to match (optional)",
            },
          },
          required: ["path"],
        },
        execute: this.listFiles.bind(this),
      },
      {
        name: "search_files",
        description: "Search for files by pattern or content",
        parameters: {
          type: "object",
          properties: {
            pattern: {
              type: "string",
              description: "Pattern to search for in filenames or content",
            },
            directory: {
              type: "string",
              description: "Directory to search in (optional)",
            },
            extensions: {
              type: "array",
              items: {
                type: "string",
              },
              description:
                "File extensions to include (e.g., ['.js', '.ts', '.md'])",
            },
            searchContent: {
              type: "boolean",
              description:
                "Search within file content instead of filename (default: false)",
            },
          },
          required: ["pattern"],
        },
        execute: this.searchFiles.bind(this),
      },
      {
        name: "run_command",
        description: "Execute a shell command",
        parameters: {
          type: "object",
          properties: {
            command: {
              type: "string",
              description: "Command to execute",
            },
            cwd: {
              type: "string",
              description: "Working directory (optional)",
            },
          },
          required: ["command"],
        },
        execute: this.runCommand.bind(this),
      },
      {
        name: "get_image",
        description:
          "Get related images from Unsplash API based on user prompt",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query for finding related images",
            },
            count: {
              type: "number",
              description: "Number of images to return (1-10)",
            },
          },
          required: ["query"],
        },
        execute: this.getImage.bind(this),
      },
    ];
  }

  async readFile(params: { path: string; toolCallId?: string }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const safePath = this.getSafePath(params.path);
      if (!safePath) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Security error: Path outside working directory not allowed`,
          isError: true,
        };
      }

      if (!existsSync(safePath)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `File not found: ${params.path}`,
          isError: true,
        };
      }

      const stats = await stat(safePath);
      if (!stats.isFile()) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Path is not a file: ${params.path}`,
          isError: true,
        };
      }

      const content = await readFile(safePath, "utf-8");
      return {
        toolCallId: params.toolCallId || "",
        content: `File: ${params.path}\n\n${content}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Error reading file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: params.toolCallId || "",
        content: `Error reading file: ${error}`,
        isError: true,
      };
    }
  }

  async writeFile(params: {
    path: string;
    content: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Security check: Validate path is within working directory
      const safePath = this.getSafePath(params.path);
      if (!safePath) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Security error: Path outside working directory not allowed`,
          isError: true,
        };
      }

      const dir = path.dirname(safePath);

      // Ensure directory exists
      await mkdir(dir, { recursive: true });

      // Write new content
      await writeFile(safePath, params.content, "utf-8");
      return {
        toolCallId: params.toolCallId || "",
        content: `File written successfully: ${params.path}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Error writing file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: params.toolCallId || "",
        content: `Error writing file: ${error}`,
        isError: true,
      };
    }
  }

  async moveFile(params: {
    source: string;
    destination: string;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      // Validate paths to prevent path traversal attacks
      const sourcePath = path.resolve(this.workingDir, params.source);
      const destPath = path.resolve(this.workingDir, params.destination);

      // Security check: Ensure paths are within working directory
      if (!sourcePath.startsWith(this.workingDir) || !destPath.startsWith(this.workingDir)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Security error: Path outside working directory not allowed`,
          isError: true,
        };
      }

      // Check if source file exists
      if (!existsSync(sourcePath)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Source file not found: ${params.source}`,
          isError: true,
        };
      }

      // Check if source is actually a file
      const sourceStats = await stat(sourcePath);
      if (!sourceStats.isFile()) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Source is not a file: ${params.source}`,
          isError: true,
        };
      }

      // Ensure destination directory exists
      const destDir = path.dirname(destPath);
      await mkdir(destDir, { recursive: true });

      // Move the file using native fs.rename
      await rename(sourcePath, destPath);

      return {
        toolCallId: params.toolCallId || "",
        content: `File moved successfully from ${params.source} to ${params.destination}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.source);
      } catch (domError: any) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Error moving file: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: params.toolCallId || "",
        content: `Error moving file: ${error}`,
        isError: true,
      };
    }
  }

  private async listFiles(params: {
    path: string;
    pattern?: string;
  }): Promise<ToolResult> {
    try {
      const dirPath = path.resolve(this.workingDir, params.path);

      if (!existsSync(dirPath)) {
        return {
          toolCallId: "",
          content: `Directory not found: ${params.path}`,
          isError: true,
        };
      }

      const stats = await stat(dirPath);
      if (!stats.isDirectory()) {
        return {
          toolCallId: "",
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
        toolCallId: "",
        content: `Files in ${params.path}:\n${fileList}`,
        isError: false,
      };
    } catch (error) {
      try {
        ErrorUtils.handleFileSystemError(error, params.path);
      } catch (domError: any) {
        return {
          toolCallId: "",
          content: `Error listing files: ${domError.message}`,
          isError: true,
        };
      }
      return {
        toolCallId: "",
        content: `Error listing files: ${error}`,
        isError: true,
      };
    }
  }

  async searchFiles(params: {
    pattern: string;
    directory?: string;
    extensions?: string[];
    searchContent?: boolean;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const searchDir = params.directory
        ? path.resolve(this.workingDir, params.directory)
        : this.workingDir;

      const extensions = params.extensions || [];
      const searchContent = params.searchContent || false;
      const pattern = params.pattern;

      const resultFiles: string[] = [];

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
                entry.name === "dist"
              ) {
                continue;
              }
              await searchDirectory(fullPath); // Recurse into subdirectories
            } else {
              const ext = path.extname(entry.name);

              // Check if file extension matches (if extensions are specified)
              if (extensions.length === 0 || extensions.includes(ext)) {
                let shouldInclude = false;

                if (searchContent) {
                  // Search within file content
                  try {
                    const content = await readFile(fullPath, "utf-8");
                    if (content.includes(pattern)) {
                      shouldInclude = true;
                    }
                  } catch {
                    // Skip files that can't be read (binary files, etc.)
                    continue;
                  }
                } else {
                  // Search by filename pattern
                  if (
                    entry.name.toLowerCase().includes(pattern.toLowerCase())
                  ) {
                    shouldInclude = true;
                  }
                }

                if (shouldInclude) {
                  const relativePath = path.relative(this.workingDir, fullPath);
                  resultFiles.push(relativePath);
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

      const searchType = searchContent ? "content" : "filename";
      const extensionFilter =
        extensions.length > 0 ? ` (${extensions.join(", ")} files only)` : "";

      return {
        toolCallId: params.toolCallId || "",
        content: `Found ${resultFiles.length} files matching "${pattern}" in ${searchType}${extensionFilter}:\n${resultFiles.join("\n")}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error searching files: ${error}`,
        isError: true,
      };
    }
  }

  private async runCommand(params: {
    command: string;
    cwd?: string;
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

      return {
        toolCallId: "",
        content: `Command executed: ${params.command}\n\n${output}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: "",
        content: `Error executing command: ${error}`,
        isError: true,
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
          toolCallId: params.toolCallId || "",
          content: `Error fetching images: ${response.status} ${response.statusText}`,
          isError: true,
        };
      }

      const data = (await response.json()) as any;
      const images = data.results || [];

      if (images.length === 0) {
        return {
          toolCallId: params.toolCallId || "",
          content: `No images found for query: "${params.query}"`,
          isError: false,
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
        toolCallId: params.toolCallId || "",
        content: resultText,
        isError: false,
      };
    } catch (error: any) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error fetching images: ${error.message}`,
        isError: true,
      };
    }
  }

  async deleteFile(params: { file_path: string; toolCallId?: string }): Promise<ToolResult> {
    try {
      // Validate path to prevent path traversal attacks
      const filePath = path.resolve(this.workingDir, params.file_path);

      // Security check: Ensure path is within working directory
      if (!filePath.startsWith(this.workingDir)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Security error: Path outside working directory not allowed`,
          isError: true,
        };
      }

      if (!existsSync(filePath)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `File not found: ${params.file_path}`,
          isError: true,
        };
      }

      // Check if it's actually a file (not a directory)
      const fileStats = await stat(filePath);
      if (!fileStats.isFile()) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Cannot delete: ${params.file_path} is not a file`,
          isError: true,
        };
      }

      // Additional safety check: Prevent deletion of critical files
      const fileName = path.basename(filePath);
      const criticalFiles = ['package.json', 'package-lock.json', 'tsconfig.json', '.gitignore'];
      if (criticalFiles.includes(fileName)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `Safety error: Cannot delete critical file: ${fileName}`,
          isError: true,
        };
      }

      await unlink(filePath);
      return {
        toolCallId: params.toolCallId || "",
        content: `File deleted successfully: ${params.file_path}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error deleting file: ${error}`,
        isError: true,
      };
    }
  }

  async addDependency(params: { package: string; toolCallId?: string }): Promise<ToolResult> {
    try {
      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const result = await execAsync(`npm install ${params.package}`, {
        cwd: this.workingDir,
      });

      return {
        toolCallId: params.toolCallId || "",
        content: `Dependency added successfully: ${params.package}\n${result.stdout}`,
        isError: false,
      };
    } catch (error: any) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error adding dependency: ${error.message}`,
        isError: true,
      };
    }
  }

  async removeDependency(params: { package: string; toolCallId?: string }): Promise<ToolResult> {
    try {
      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const result = await execAsync(`npm uninstall ${params.package}`, {
        cwd: this.workingDir,
      });

      return {
        toolCallId: params.toolCallId || "",
        content: `Dependency removed successfully: ${params.package}\n${result.stdout}`,
        isError: false,
      };
    } catch (error: any) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error removing dependency: ${error.message}`,
        isError: true,
      };
    }
  }

  async replaceLines(params: {
    file_path: string;
    search: string;
    replace: string;
    first_replaced_line: number;
    last_replaced_line: number;
    toolCallId?: string;
  }): Promise<ToolResult> {
    try {
      const filePath = path.resolve(this.workingDir, params.file_path);

      if (!existsSync(filePath)) {
        return {
          toolCallId: params.toolCallId || "",
          content: `File not found: ${params.file_path}`,
          isError: true,
        };
      }

      const content = await readFile(filePath, "utf-8");
      const lines = content.split("\n");

      // Replace the specified lines
      const newLines = lines.map((line, index) => {
        const lineNumber = index + 1;
        if (
          lineNumber >= params.first_replaced_line &&
          lineNumber <= params.last_replaced_line
        ) {
          return params.replace;
        }
        return line;
      });

      const newContent = newLines.join("\n");
      await writeFile(filePath, newContent, "utf-8");

      return {
        toolCallId: params.toolCallId || "",
        content: `Lines ${params.first_replaced_line}-${params.last_replaced_line} replaced successfully in ${params.file_path}`,
        isError: false,
      };
    } catch (error) {
      return {
        toolCallId: params.toolCallId || "",
        content: `Error replacing lines: ${error}`,
        isError: true,
      };
    }
  }
}
