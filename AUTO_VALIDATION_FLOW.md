# AI Code Auto-Validation & Auto-Fix Flow

## Overview
When the extension detects AI-generated code, it automatically triggers a validation and fix cycle to ensure code quality.

## How It Works

### 1. **AI Code Detection**
The extension monitors code changes and detects AI-generated code based on:
- **Large changes**: More than 200 characters or 5+ change events
- **Rapid changes**: Large chunks of code appearing within 100ms

### 2. **Automatic Validation Flow**
When AI code is detected:
1. **Wait for completion**: 500ms debounce to let AI finish generating
2. **Run validation**: Send code to validation layers to detect issues
3. **Display diagnostics**: Show errors/warnings in the editor

### 3. **Auto-Fix Application**
If issues are found:
1. **Filter fixable issues**: Identify issues with suggested fixes
2. **Send to AutoFixEngine**: Apply fixes to the file
3. **Reload document**: Show the updated, fixed code
4. **Re-validate**: Check if all issues are resolved

## Status Messages

| Status | Meaning |
|--------|---------|
| 🔍 Validating AI code... | Validation in progress |
| 🔧 Applying fixes... | AutoFixEngine is fixing issues |
| ✨ Fixed N issues | Successfully applied fixes |
| ✅ All issues fixed | All problems resolved |
| ⚠️ N issues remain | Some issues couldn't be auto-fixed |
| ❌ Fix failed | AutoFixEngine encountered an error |

## Enable/Disable Auto-Fix

### Enable Auto-Fix Mode
```typescript
// Run command in VS Code
aiValidator.enableAutoFix
```

### Disable Auto-Fix Mode
```typescript
// Run command in VS Code
aiValidator.disableAutoFix
```

## Configuration

Set these in VS Code settings:
- `aiValidator.autoFixEnabled`: Enable/disable auto-fix mode
- `aiValidator.maxIssues`: Maximum issues to process (default: 100)
- `aiValidator.privacyMode`: Privacy settings for validation

## Logs

Watch the console for detailed logs:
- `[AI Validator] Detected potential AI-generated code`
- `[AI Validator] Starting validation`
- `[AI Validator] Validation complete. Found N issues`
- `[AI Validator] AutoFixEngine successfully applied N fixes`

## Flow Diagram

```mermaid
graph TD
    A[AI Code Detected] --> B[Wait 500ms]
    B --> C[Run Validation]
    C --> D{Issues Found?}
    D -->|No| E[✅ No issues]
    D -->|Yes| F[Display Diagnostics]
    F --> G{Fixable Issues?}
    G -->|No| H[⚠️ Manual fix needed]
    G -->|Yes| I[Send to AutoFixEngine]
    I --> J[Apply Fixes]
    J --> K[Reload Document]
    K --> L[Re-validate]
    L --> M{All Fixed?}
    M -->|Yes| N[✅ All issues fixed]
    M -->|No| O[⚠️ Issues remain]
```
