# Architecture: cline-main as Villa Code Autofix Engine

**Status:** IMPLEMENTED (scoped headless use)  
**Last updated:** 2026-06-14

---

## System Overview

cline-main is an open-source AI coding assistant (Cline, originally a VS Code extension) that Villa Code uses exclusively as a **headless file-editing engine**. The VS Code UI layer is completely stripped — only the core AI task loop, file editing tools, and state management are used.

---

## Component Map

```
┌─────────────────────────────────────────────────┐
│  Villa Code API (apps/api)                      │
│                                                 │
│  POST /api/v1/autofix                           │
│    │                                            │
│    ▼                                            │
│  cline-engine.ts (singleton wrapper)            │
│    │                                            │
│    ├── require('dist-autofix/autofix-entry.cjs')│
│    │      ↓                                     │
│    │   HostProvider.initialize()                │
│    │   StateManager.setApiConfiguration(...)    │
│    │   new Controller({ stateManager })         │
│    │                                            │
│    └── controller.initTask(prompt, ..., root)   │
│           ↓                                     │
│        Task.startTask()                         │
│           ↓                                     │
│        API stream → AI response                 │
│           ↓                                     │
│        Tool: replace_in_file                    │
│           ↓                                     │
│        constructNewFileContent(diff, file)      │
│           ↓                                     │
│        fs.writeFileSync(absolutePath)           │
│           ↓                                     │
│        attempt_completion                       │
│                                                 │
└─────────────────────────────────────────────────┘
```

---

## Key Design Decisions

| Decision | Rationale |
|---|---|
| Pre-built CJS bundle, not TS compilation | Avoids ts-node intercepting `.cjs` files; faster boot |
| Singleton Controller | Simplicity; cline-main's task lock already prevents concurrency |
| yoloMode enabled | Without it, `shouldAutoApproveToolWithPath()` fails in headless (no CWD match) |
| `replace_in_file` preferred over `write_to_file` | Surgical edits; whole-file regeneration drops code with weak models |
| Polling `didCompleteReadingStream` | Cline's `attempt_completion` waits for human ack; headless has no human |
| Disk-based change detection in CLI | More reliable than `didEditFile` flag (which may not be set before task loop exits) |

---

## Data Flow Summary

1. **Prompt construction** (router.ts): issue JSON + full file content → string prompt
2. **Task start** (controller): acquires lock, creates Task, starts async AI loop
3. **AI streaming** (core/api/providers/openrouter.ts): tokens arrive, parsed for tool calls
4. **Tool execution** (WriteToFileToolHandler): `replace_in_file` → `constructNewFileContent` → `fs.writeFileSync`
5. **Completion** (AttemptCompletionHandler): signals done; Villa Code polls `didCompleteReadingStream`
6. **CLI reads diff** (diff endpoint): reads before (snapshot) vs after (current disk) → shows unified diff
7. **Accept/reject** (accept/reject endpoints): accept clears snapshot; reject restores original from snapshot

---

## Constraints

- **One task at a time** — global singleton Controller + task lock
- **No concurrent users** — needs queuing or per-user instances to scale
- **Model quality is critical** — SEARCH/REPLACE accuracy depends on model capability
- **Bundle must be rebuilt after source changes** — no hot reload for cline-main source

---

## Scoped External Code

| Aspect | Detail |
|---|---|
| Source | https://github.com/cline/cline |
| License | Apache-2.0 |
| Used feature | Headless AI file editing (Controller + WriteToFileToolHandler + diff engine) |
| Unused features | VS Code UI, CLI TUI, MCP servers, browser automation, checkpoints, 29+ AI providers |
| Build artifact | `dist-autofix/autofix-entry.cjs` (44.6 MB pre-built CJS bundle) |
