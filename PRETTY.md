# Pretty CLI Configuration

This file contains project-specific instructions and preferences for Pretty CLI.

## Project Setup

This is a TypeScript Node.js project with the following structure:
- `src/` - Source code
- `dist/` - Compiled output
- `package.json` - Dependencies and scripts
- `tsconfig.json` - TypeScript configuration

## Code Style

- Use TypeScript for all new code
- Follow ESLint configuration
- Use Prettier for formatting
- Prefer async/await over promises
- Use meaningful variable names
- Add JSDoc comments for functions

## Common Commands

```bash
# Development
npm run dev          # Run in development mode
npm run build        # Build for production
npm run test         # Run tests
npm run lint         # Lint code
npm run format       # Format code

# CLI Usage
pretty chat          # Start interactive chat
pretty run "prompt"  # Run single command
pretty config        # Configure CLI
pretty sessions      # List sessions
pretty usage         # Show usage stats
```

## File Organization

- Keep related files together
- Use descriptive file names
- Group imports: external, internal, relative
- Export types and interfaces from `types/index.ts`

## Testing

- Write unit tests for utilities
- Test CLI commands
- Mock external dependencies
- Use descriptive test names

## Documentation

- Update README.md for new features
- Add JSDoc comments
- Include usage examples
- Document configuration options 