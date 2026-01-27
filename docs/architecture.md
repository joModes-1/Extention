# VillaAI Architecture - Clean & Scalable

## Design Principle
**VillaAI is analysis-on-demand. Triggering is handled by the editor.**

## Flow Overview

### Step 1 — Trigger (Extension/IDE Layer)
- File saved
- AI generation finished  
- User runs command
- Pre-commit hook
- User pauses editing

### Step 2 — Scope Selection (Extension Layer)
- Changed files only
- Related dependency graph
- User-selected files

### Step 3 — Validation Pipeline (API Layer)
- **Local validators**: Run when user pauses editing
- **AI layer**: Runs when user pauses AND saves file

## Component Responsibilities

### API Layer (Stateless, On-demand, Deterministic)
```
✅ Validates code on request
✅ Returns structured results
✅ Maintains no state between calls
✅ No file watching logic
```

### Extension/IDE Layer (Smart Triggering)
```
✅ Detects file changes
✅ Debounces events
✅ Respects user intent
✅ Can be toggled on/off
✅ Determines when to call API
```

### AI Layer (Pure Analysis)
```
✅ Analyzes code with context
✅ Provides suggestions
✅ No auto-fixes
✅ No file watching
```

## Trigger Logic

### Local Validators (Lightweight)
- **When**: User pauses typing (debounced, ~2s)
- **Why**: Fast feedback on syntax/type errors
- **Scope**: Current file only

### AI Layer (Heavyweight)
- **When**: User pauses AND saves file
- **Why**: Comprehensive analysis with full context
- **Scope**: File + dependency graph

## What's missing (Triggering & Scope)
 
 ❌ No automatic detection of changed files
 
 ❌ No dependency graph analysis for scope
 
 ❌ No "related files" validation
 
 ❌ No batch validation of multiple files

## Implementation Notes

- **API remains stateless** - no file watching
- **Extension handles all triggering logic**
- **AI layer stays pure analysis**
- **Clean separation of concerns**

This architecture ensures:
- API stays focused and fast
- Extension provides smart UX
- AI layer provides deep insights
- System scales cleanly
