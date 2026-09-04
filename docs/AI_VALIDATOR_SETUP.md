# AI Validator Extension Setup for Windsurf

## Quick Start

### Method 1: Development Mode (Easiest)

1. **Open the extension folder in Windsurf:**
   ```
   cd extensions\vscode
   code .
   ```

2. **Run the extension in development:**
   - Press `F5` in Windsurf
   - A new Windsurf window will open with the extension loaded
   - This is the development instance

3. **Test the extension:**
   - Open any JavaScript/TypeScript file
   - Make large code changes (paste 100+ characters)
   - Check the Developer Console (F12) for logs

### Method 2: Install as VSIX

1. **Package the extension:**
   ```bash
   cd extensions\vscode
   npx @vscode/vsce package --no-dependencies
   ```

2. **Install in Windsurf:**
   - Open Command Palette: `Ctrl+Shift+P`
   - Run: `Extensions: Install from VSIX...`
   - Select: `ai-validator-vscode-1.0.0.vsix`

### Configuration

Add these to your Windsurf settings (`Ctrl+,` then click "Open Settings (JSON)"):

```json
{
  "aiValidator.apiUrl": "http://localhost:3000",
  "aiValidator.apiKey": "test-api-key",
  "aiValidator.autoFixEnabled": true,
  "aiValidator.autoValidate": true,
  "aiValidator.privacyMode": "third-party-allowed"
}
```

## Verification

### Check Extension is Active

1. Open Developer Tools: `F12`
2. Go to Console tab
3. You should see:
   ```
   ✅ [AI Validator] Auto-fix enabled by default on startup
   [AI Validator] Extension activated
   ```

### Test AI Detection

1. Create a new `.js` file
2. Paste this code:
   ```javascript
   function test() {
       console.log("test");  // Should trigger
       var x = 5;            // auto-fix
       if(x == 5) {          // detection
           return true
       }
   }
   ```

3. Watch the console for:
   ```
   🤖 [AI Validator] Detected potential AI-generated code
   🔍 Validating AI code...
   🔧 Applying fixes...
   ```

### Troubleshooting

**Extension not loading?**
- Make sure API server is running: `pnpm dev:api`
- Check port 3000 is accessible: `http://localhost:3000/api/v1/health`
- Reload Windsurf: `Ctrl+Shift+P` → "Developer: Reload Window"

**Auto-fix not triggering?**
- Check settings: `aiValidator.autoFixEnabled` must be `true`
- Verify thresholds: Need 100+ chars or 3+ rapid changes
- Look for multi-line pastes (AI tools often paste multiple lines)

**No console logs?**
- Open Developer Tools: `Help` → `Toggle Developer Tools`
- Filter console by "[AI Validator]"
- Check Output panel: `View` → `Output` → Select "AI Validator" from dropdown

## API Server Status

Run this command to check if everything is working:

```bash
node test/test-ai-auto-fix.js
```

Expected output:
- ✅ Server is healthy
- ✅ Auto-fix enabled
- ✅ Default confidence working
- ✅ Fixes applied successfully
