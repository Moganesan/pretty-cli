# Pretty CLI 🤖

A powerful CLI code assistant with token optimization and session management, built with TypeScript and Node.js.

## Features

### 🧠 **Smart Token Optimization**
- **Selective Context Loading**: Only sends relevant files to reduce token usage
- **Conversation Summarization**: Automatically summarizes long conversations to maintain context
- **Tool-Based File Access**: AI requests specific files instead of receiving everything
- **Version Control**: Tracks file changes with versioning
- **Session Isolation**: Each session maintains separate context

### 📊 **Token Usage Monitoring**
- Real-time token tracking for each session
- Cost estimation and usage statistics
- Detailed breakdown of input/output tokens
- Session-level and global usage tracking

### 💾 **Session Management**
- Persistent conversation history
- Session resumption and management
- Automatic session titling
- File change tracking with versioning

### 🛠️ **Built-in Tools**
- `read_file`: Read file contents
- `write_file`: Write or update files
- `list_files`: List directory contents
- `search_files`: Search for files by pattern
- `run_command`: Execute shell commands

## Installation

```bash
# Clone the repository
git clone <repository-url>
cd pretty-cli

# Install dependencies
npm install

# Build the project
npm run build

# Link globally (optional)
npm link
```

## Setup

1. **Get your Anthropic API key** from [Anthropic Console](https://console.anthropic.com/)

2. **Configure the CLI**:
   ```bash
   pretty config
   ```
   - Set your API key
   - Choose your preferred model
   - Configure context paths
   - Set max tokens

## Usage

### Interactive Chat
```bash
# Start a new chat session
pretty chat

# Resume a specific session
pretty chat -s <session-id>
```

### Single Command
```bash
# Run a single command
pretty run "Create a React component for a todo list"

# Use a specific session
pretty run "Add TypeScript types" -s <session-id>
```

### Session Management
```bash
# List all sessions
pretty sessions

# Show usage statistics
pretty usage
```

### Configuration
```bash
# Configure the CLI
pretty config
```

## Commands

### Chat Commands
- `help` - Show help information
- `usage` - Show current session usage
- `quit` or `exit` - Exit the chat

### Configuration Options
- **API Key**: Set your Anthropic API key
- **Model**: Choose between Claude models
- **Max Tokens**: Set maximum response length
- **Context Paths**: Configure which files to include as context

## Token Optimization Features

### 1. **Selective Context Loading**
Only relevant files are sent to the AI based on your request:
```bash
# Only sends package.json and src files when needed
pretty run "What dependencies are installed?"
```

### 2. **Conversation Summarization**
Long conversations are automatically summarized to maintain context:
```bash
# After many messages, the AI will summarize the conversation
# and continue with the summary + recent messages
```

### 3. **Tool-Based File Access**
The AI can request specific files when needed:
```bash
# AI will request specific files instead of receiving everything
pretty run "Read the main component file"
```

### 4. **Version Control**
All file changes are tracked with versioning:
```bash
# Each file modification is versioned and tracked
pretty run "Update the navbar component"
```

### 5. **Session Isolation**
Each session maintains separate context:
```bash
# Different sessions don't interfere with each other
pretty chat -s session1
pretty chat -s session2
```

## Configuration

### Default Context Paths
- `package.json` - Project configuration
- `README.md` - Project documentation
- `PRETTY.md` - Pretty CLI specific instructions
- `.prettyrc` - Pretty CLI configuration
- `tsconfig.json` - TypeScript configuration
- `src/**/*.ts` - TypeScript source files
- `src/**/*.js` - JavaScript source files

### Environment Variables
- `ANTHROPIC_API_KEY` - Your Anthropic API key
- `MODEL` - Set to 'local' for Ollama or 'remote' for Anthropic (defaults to 'remote')
- `OLLAMA_URL` - Ollama server URL (defaults to 'http://localhost:11434')
- `DISABLE_BACKEND_LOGGING` - Set to 'true' to disable backend logging and avoid connection errors

## Project Structure

```
pretty-cli/
├── src/
│   ├── core/           # Core functionality
│   ├── services/       # Service layer
│   │   ├── database.ts # Database operations
│   │   ├── ai.ts       # AI service
│   │   └── tools.ts    # File tools
│   ├── utils/          # Utilities
│   ├── types/          # TypeScript types
│   ├── config/         # Configuration
│   └── index.ts        # Main CLI
├── dist/               # Compiled JavaScript
├── package.json
├── tsconfig.json
└── README.md
```

## Database Schema

The CLI uses SQLite to store:
- **Sessions**: Conversation metadata and statistics
- **Messages**: All conversation messages with metadata
- **File Versions**: Tracked file changes with versioning
- **Token Usage**: Detailed token usage tracking

## Cost Optimization

The CLI is designed to minimize API costs:
- **Smart context selection** reduces input tokens
- **Conversation summarization** maintains context without full history
- **Tool-based access** only loads files when needed
- **Token monitoring** helps track usage

## Development

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Build for production
npm run build

# Run tests
npm test

# Lint code
npm run lint

# Format code
npm run format
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## License

MIT License - see LICENSE file for details.

## Support

For issues and questions:
1. Check the documentation
2. Search existing issues
3. Create a new issue with details

---

**Pretty CLI** - Making AI-assisted development efficient and cost-effective! 🚀
