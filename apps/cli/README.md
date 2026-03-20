# AI Validator CLI

Command-line interface for AI-powered code validation. Validate your code from the terminal with AI assistance.

## Installation

```bash
# From project root
pnpm install
pnpm --filter @ai-validator/cli build

# Or install globally
npm i -g @ai-validator/cli
```

## Quick Start

```bash
# Validate a file
ai-validator validate src/app.ts

# Interactive chat about code
ai-validator chat src/app.ts

# Watch files for changes
ai-validator watch src/ --pattern "*.ts"
```

## Commands

### `validate <file>`
Validate a code file with AI-powered analysis.

```bash
ai-validator validate src/app.ts
ai-validator validate src/app.ts --format json
ai-validator validate src/app.ts --output results.json
```

Options:
- `-f, --format <format>` - Output format: `table` (default), `json`, `plain`
- `-o, --output <file>` - Save results to file
- `--fix` - Auto-fix issues where possible
- `--no-cache` - Skip cache and force re-validation

### `chat <file>`
Interactive chat with AI about code issues.

```bash
ai-validator chat src/app.ts
```

Commands in chat mode:
- `/help` - Show help
- `/clear` - Clear conversation
- `/fix` - Apply AI-suggested fixes
- `/exit` - Exit chat

### `watch [directory]`
Watch files for changes and auto-validate.

```bash
ai-validator watch
ai-validator watch src/ --pattern "*.ts,*.js"
ai-validator watch . --debounce 1000
```

Options:
- `-p, --pattern <pattern>` - File patterns to watch (default: `*.ts,*.js`)
- `-d, --debounce <ms>` - Debounce delay in milliseconds (default: 500)

### `config`
Manage CLI configuration.

```bash
ai-validator config --list
ai-validator config --get apiUrl
ai-validator config --set apiUrl=http://localhost:3000
ai-validator config --set apiKey=your-key
```

### `history`
Show validation history.

```bash
ai-validator history
ai-validator history --limit 20
ai-validator history --file "app.ts"
```

## Configuration

Config is stored in `~/.ai-validator/config.json`:

```json
{
  "apiUrl": "http://localhost:3000",
  "apiKey": "test-api-key",
  "userId": "cli-user",
  "defaultFormat": "table",
  "cacheEnabled": true,
  "watchDebounceMs": 500
}
```

## Output Formats

### Table (default)
```
┌──────────┬─────────────────────────────┬────────┬──────┐
│ Severity │ Message                     │ Line   │ Rule │
├──────────┼─────────────────────────────┼────────┼──────┤
│ ● error  │ Unused variable 'foo'       │ 15:3   │ TS6133│
│ ● warning│ Consider using const        │ 22:1   │ prefer-const│
└──────────┴─────────────────────────────┴────────┴──────┘
```

### JSON
```json
{
  "file": "src/app.ts",
  "timestamp": "2024-01-15T10:30:00Z",
  "issues": [...]
}
```

### Plain
```
src/app.ts:15:3 - error - Unused variable 'foo' (TS6133)
src/app.ts:22:1 - warning - Consider using const (prefer-const)
```

## Environment Variables

- `AI_VALIDATOR_API_URL` - Override API URL
- `AI_VALIDATOR_API_KEY` - Override API key
- `AI_VALIDATOR_VERBOSE` - Enable verbose output

## Integration with VS Code Extension

The CLI shares validation cache and history with the VS Code extension. Validations performed in the CLI appear in the extension's history and vice versa.

## License

MIT
