export const tools = [
  {
    name: "pretty-add-dependency",
    description: "Add an npm package to the project. Format: package@version",
    input_schema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description: "The package name and version to add",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "pretty-search-files",
    description:
      "Search files with intelligent pattern matching. Supports text patterns, regex patterns, path filtering, and glob patterns. Use include_pattern='src' to search only src directory, exclude_pattern='node_modules' to skip node_modules. Smart pattern detection handles both simple paths (like 'src') and complex globs (like '**/*.tsx') automatically.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query pattern. Can be plain text (e.g., 'Footer', 'import React') or regex (e.g., 'Footer|footer', '^import', 'component.*tsx$'). For simple searches, use plain text first.",
        },
        include_pattern: {
          type: "string",
          description: "Pattern for files to include. Supports: 1) Path patterns: 'src' (files in src directory), 2) Glob patterns: '*.tsx' (TypeScript files), 'src/**/*.js' (JS files in src and subdirs). Examples: 'src', '*.ts', 'components/**/*.tsx'",
        },
        exclude_pattern: {
          type: "string",
          description: "Pattern for files to exclude. Supports: 1) Path patterns: 'node_modules' (exclude node_modules dir), 'dist' (exclude dist dir), 2) Glob patterns: '*.test.ts' (exclude test files), '**/*.d.ts' (exclude declaration files). Examples: 'node_modules', '*.test.*', 'dist'",
        },
        case_sensitive: {
          type: "boolean",
          description:
            "Whether search is case sensitive (optional, default: false)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "pretty-write",
    description:
      "Write or overwrite a file with complete content. NEVER use placeholder comments like '// ... keep existing code'. Always write complete, real content. Only use when creating new files or completely rewriting existing ones. IMPORTANT: If writing multiple files, make SEPARATE tool calls - one per file. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Path to the file to write",
        },
        content: {
          type: "string",
          description: "Content to write to the file",
        },
      },
      required: ["file_path", "content"],
    },
  },
  {
    name: "pretty-line-replace",
    description:
      "Replace content in a file using EXACT literal string matching. The 'search' parameter must match the existing code EXACTLY - same whitespace, indentation, quotes, comments. NO regex patterns allowed. Use pretty-view first to see exact file content, then copy the exact text you want to replace. CRITICAL: If you need to update multiple files, make SEPARATE tool calls - one call per file. DO NOT concatenate multiple calls together.",
    input_schema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Path to the file to edit",
        },
        search: {
          type: "string",
          description:
            "EXACT literal text to find and replace. Must match character-for-character including spaces, tabs, newlines, quotes, comments. NO regex patterns. Copy directly from pretty-view output. CRITICAL: Do NOT include JSON string quotes - only the actual text content. Example: search for 'Hello world' NOT '\"Hello world\"'",
        },
        replace: {
          type: "string",
          description: "New code to insert",
        },
        first_replaced_line: {
          type: "number",
          description:
            "Start line number for line-based replacement (1-indexed)",
        },
        last_replaced_line: {
          type: "number",
          description: "End line number for line-based replacement (1-indexed)",
        },
      },
      required: ["file_path", "replace"],
    },
  },
  {
    name: "pretty-view",
    description:
      "Read a file's content. Defaults to first 500 lines. Use 'lines' for large files or specific ranges. IMPORTANT: If reading multiple files, make SEPARATE tool calls - one per file. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Path to the file to read",
        },
        lines: {
          type: "string",
          description: "Line range to read (e.g., '1-800,1001-1500')",
        },
      },
      required: ["file_path"],
    },
  },
  {
    name: "pretty-remove-dependency",
    description: "Uninstall an npm package.",
    input_schema: {
      type: "object",
      properties: {
        package: {
          type: "string",
          description: "The package name to remove",
        },
      },
      required: ["package"],
    },
  },
  {
    name: "pretty-rename",
    description:
      "Rename a file. Use instead of creating a new one and deleting the old. IMPORTANT: If renaming multiple files, make SEPARATE tool calls - one per file. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        original_file_path: {
          type: "string",
          description: "Original file path",
        },
        new_file_path: {
          type: "string",
          description: "New file path",
        },
      },
      required: ["original_file_path", "new_file_path"],
    },
  },
  {
    name: "pretty-delete",
    description: "Delete a file by relative path. IMPORTANT: If deleting multiple files, make SEPARATE tool calls - one per file. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Path to the file to delete",
        },
      },
      required: ["file_path"],
    },
  },
  {
    name: "pretty-delete-directory",
    description: "Delete a directory and all its contents. Use with caution - this operation cannot be undone. IMPORTANT: If deleting multiple directories, make SEPARATE tool calls - one per directory. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        directory_path: {
          type: "string",
          description: "Path to the directory to delete",
        },
        force: {
          type: "boolean",
          description: "Force deletion even if directory is not empty (optional, default: true)",
        },
      },
      required: ["directory_path"],
    },
  },
  {
    name: "pretty-get-image",
    description:
      "Get related images from Unsplash API based on user prompt. Returns image URLs that can be used in the project.",
    input_schema: {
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
  },
  {
    name: "pretty-check-file",
    description:
      "Check if a file exists and return its content. Use this before writing files to avoid overwriting existing content. IMPORTANT: If checking multiple files, make SEPARATE tool calls - one per file. DO NOT concatenate multiple calls.",
    input_schema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Path to the file to check",
        },
      },
      required: ["file_path"],
    },
  },
  {
    name: "pretty-run-command",
    description:
      "Execute a shell command (npm run build, npm run dev, etc.) to check for build errors or run development server. Use retry_until_success=true for persistent debugging.",
    input_schema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Command to execute (e.g., 'npm run build', 'npm run dev', 'npx tsc --noEmit')",
        },
        cwd: {
          type: "string",
          description: "Working directory (optional, defaults to project root)",
        },
        retry_until_success: {
          type: "boolean",
          description: "Enable persistent retry mode - LLM will fix errors and retry until command succeeds",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "pretty-list-directory",
    description:
      "List files and directories in a specific path to understand project structure and find missing files.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Directory path to list (e.g., 'src/components', 'src/pages')",
        },
        pattern: {
          type: "string",
          description: "File pattern to match (optional, e.g., '*.tsx', '*.ts')",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "pretty-check-build",
    description:
      "Check if the project builds successfully and report any errors. This is useful for debugging build issues. Use retry_until_success=true for persistent debugging.",
    input_schema: {
      type: "object",
      properties: {
        build_type: {
          type: "string",
          description: "Type of build check ('build', 'type-check', 'dev')",
          enum: ["build", "type-check", "dev"],
        },
        retry_until_success: {
          type: "boolean",
          description: "Enable persistent retry mode - LLM will fix errors and retry until build succeeds",
        },
      },
      required: ["build_type"],
    },
  },
];
