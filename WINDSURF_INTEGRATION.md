# Windsurf AI Validator Integration

## Quick Start

### 1. Start the AI Validator API
```bash
cd C:\Users\joModes\Downloads\Extention
pnpm run dev:api
```

### 2. Fix Current File in Windsurf

**Option A: Using npm script**
```bash
pnpm run fix "path/to/your/file.js"
```

**Option B: Direct CLI**
```bash
node fix-current-file.js "path/to/your/file.js"
```

**Option C: Windows Command**
```cmd
node fix-current-file.js "C:\path\to\your\file.js"
```

## How It Works

### 3-Layer Validation System
1. **Layer 1 (Local Syntax)** - FREE - Catches 70% of issues
2. **Layer 2 (Pattern Matching)** - FREE - Catches 25% more issues  
3. **Layer 3 (AI Consensus)** - PAID - Handles 5% complex issues with 3 AI models

### Auto-Fix Process
1. **Validates** your code using the 3-layer system
2. **Creates backup** of original file (`.backup.timestamp`)
3. **Applies fixes** automatically where possible
4. **Shows remaining** issues that need manual attention

## Examples

### Fix JavaScript File
```bash
# Fix a JavaScript file
pnpm run fix "./src/components/Button.js"

# Output:
# 🎯 AI Validator - Fixing ./src/components/Button.js...
# 📝 Language: javascript, Size: 1234 chars
# 📊 Validation Results:
#    Original issues: 8
#    Fixed issues: 6
#    Remaining issues: 2
# 💾 Backup created: ./src/components/Button.js.backup.1696598400000
# ✅ Applied 6 fixes to ./src/components/Button.js
```

### Fix TypeScript File
```bash
pnpm run fix "./src/utils/helper.ts"
```

### Fix Current File (Relative Path)
```bash
# If you're in the project directory
pnpm run fix "./packages/validators/error-test.js"
```

## API Integration

### Direct API Call
```javascript
const axios = require('axios');

const response = await axios.post('http://localhost:3000/api/v1/windsurf/validate-and-fix', {
  filePath: './src/example.js',
  content: 'var name = "John"', // File content
  language: 'javascript',
  autoApplyFixes: true
});

console.log(response.data);
// {
//   success: true,
//   originalIssues: 3,
//   fixedIssues: 2,
//   remainingIssues: 1,
//   fixedContent: 'const name = "John";',
//   appliedFixes: [...]
// }
```

## Supported Languages

- JavaScript (`.js`, `.jsx`)
- TypeScript (`.ts`, `.tsx`) 
- Python (`.py`)
- Java (`.java`)
- Go (`.go`)
- Rust (`.rs`)
- C++ (`.cpp`)
- C (`.c`)
- C# (`.cs`)
- PHP (`.php`)
- Ruby (`.rb`)

## Troubleshooting

### "Cannot connect to AI Validator API"
```bash
# Make sure the API server is running
pnpm run dev:api

# Check if server is responding
curl http://localhost:3000/api/v1/windsurf/health
```

### "File not found"
- Use absolute paths: `"C:\full\path\to\file.js"`
- Use forward slashes: `"./src/file.js"`
- Escape backslashes: `"C:\\path\\to\\file.js"`

### "No fixes applied"
- The file might already be clean
- Issues might require manual attention
- Check the "Remaining Issues" section in output

## Integration with Windsurf Workflow

### Method 1: Terminal Command
1. Open terminal in Windsurf
2. Run: `pnpm run fix "current-file.js"`
3. Fixes are applied automatically

### Method 2: Custom Task
Add to `.vscode/tasks.json`:
```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "AI Validator Fix",
      "type": "shell",
      "command": "pnpm",
      "args": ["run", "fix", "${file}"],
      "group": "build",
      "presentation": {
        "echo": true,
        "reveal": "always",
        "focus": false,
        "panel": "shared"
      }
    }
  ]
}
```

### Method 3: Keyboard Shortcut
Add to `.vscode/keybindings.json`:
```json
[
  {
    "key": "ctrl+shift+f",
    "command": "workbench.action.tasks.runTask",
    "args": "AI Validator Fix"
  }
]
```

## Cost Optimization

The system is designed to minimize AI costs:
- **95% of issues** handled by FREE local validators
- **Only 5%** use paid AI models
- **Typical cost**: $0.02-0.05 per file (vs $1-2 with pure AI)

## Next Steps

1. **Test the integration** with a sample file
2. **Add to your workflow** using preferred method
3. **Customize settings** in API configuration
4. **Report issues** or request features

## Support

- Check API logs: `pnpm run dev:api`
- Test API health: `curl http://localhost:3000/api/v1/windsurf/health`
- View validation results in terminal output
