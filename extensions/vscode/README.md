# AI Validator

Privacy-focused AI validation for code, text, and design. Get intelligent code review and validation directly in VS Code.

## Features

- **AI-Powered Validation** - Validate code using Claude AI for intelligent suggestions
- **Multi-Language Support** - Supports JavaScript, TypeScript, Python, Java, C#, C++, and more
- **Project Validation** - Validate entire projects with progress tracking
- **Privacy Modes** - Choose from local-only, third-party-allowed, or enterprise privacy modes
- **Real-time Feedback** - Optional auto-validation on file save

## Requirements

- VS Code 1.75.0 or higher
- AI Validator API server (self-hosted or cloud)

## Extension Settings

This extension contributes the following settings:

- `aiValidator.apiUrl`: API server URL (default: http://localhost:3000)
- `aiValidator.apiKey`: API key for authentication
- `aiValidator.privacyMode`: Privacy mode for data handling
- `aiValidator.autoValidate`: Automatically validate files on save
- `aiValidator.debounceDelay`: Delay before triggering validation (ms)
- `aiValidator.maxIssues`: Maximum issues to display (-1 for unlimited)

## Usage

1. Login: `AI Validator: Login` command
2. Validate File: `Ctrl+Shift+V` (or `Cmd+Shift+V` on Mac)
3. Validate Project: `AI Validator: Validate Project`
4. Open Panel: Click the shield icon in the activity bar

## Privacy

Your code is processed according to your selected privacy mode. See documentation for details.

## License

MIT
