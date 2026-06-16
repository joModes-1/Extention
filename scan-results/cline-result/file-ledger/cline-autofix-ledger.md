# File and Function Ledger — cline-main Autofix Surface

Only files in the autofix execution path are fully documented. Unscanned files are listed in Section B.

---

## Section A: Scanned Files

---

### `src/autofix-entry.ts`

**Purpose:** Autofix bundle entry point — re-exports the 6 classes Villa Code needs.  
**Exports:** `HostProvider`, `StateManager`, `Controller`, `Logger`, `createStorageContext`, `ClineEndpoint`  
**Critical note:** Must import `@/utils/path` first to register `String.prototype.toPosix`. If this import is removed, `write_to_file` throws `TypeError`.  
**Flaws:** None in this file. The ordering requirement is documented in a comment.

---

### `build-autofix-server.mjs`

**Purpose:** esbuild script that compiles TypeScript source into two CJS bundles.  
**Outputs:** `dist-autofix/host-provider-standalone.cjs`, `dist-autofix/autofix-entry.cjs`  
**Plugins:**
- `alias-resolver` — maps `@/`, `@core/`, `@shared/`, etc. to `src/` subdirectories
- `vscode-shim` — replaces `import 'vscode'` with `src/vscode-shim.ts`; redirects `host-provider` to standalone; stubs `open` package
**External:** `better-sqlite3`, `fsevents` (native modules, not bundled)  
**Compiler quirk:** `useDefineForClassFields: false` required for `experimentalDecorators` to work (async generators on decorated classes break otherwise)  
**Flaws:** No CI hook, no watch mode, manual rebuild required.

---

### `dist-autofix/autofix-entry.cjs`

**Purpose:** Pre-compiled CJS bundle consumed by `cline-engine.ts` at runtime.  
**Size:** 44.6 MB (includes all 30+ AI providers, all tool handlers, all system prompt components)  
**Status:** IMPLEMENTED — currently working  
**Risk:** Must be rebuilt after any `src/` change. There is no automatic rebuild step.

---

### `src/hosts/host-provider-standalone.ts`

**Purpose:** Headless host implementation — stubs all VS Code APIs so Cline can run in Node.js without a VS Code process.  
**Class:** `HostProvider` (static singleton)  
**Key methods:**

| Method | Signature | Returns | Notes |
|---|---|---|---|
| `initialize` | `static initialize(): void` | void | Creates singleton; idempotent |
| `overrideWorkspacePaths` | `static overrideWorkspacePaths(paths: string[] \| null): void` | void | Sets workspace root for file resolution |
| `workspace.getWorkspacePaths` | `async () => WorkspacePaths` | `{ paths: string[] }` | Returns `overriddenWorkspacePaths ?? [process.cwd()]` |
| `diff.saveDocument` | `async () => void` | void | No-op in headless |
| `diff.showDiff` | various | no-op | No IDE to show diff |
| `window.showMessage` | various | no-op | No IDE to show messages |

**Flaws:** None in the standalone host itself. The VS Code host in `src/hosts/vscode/` is unscanned.

---

### `src/core/storage/StateManager.ts`

**Purpose:** In-memory state cache with debounced file persistence.  
**Class:** `StateManager` (initialized via `StateManager.initialize(storage)`)

**Key methods:**

| Method | Signature | What it does |
|---|---|---|
| `initialize` | `static async initialize(storage): Promise<StateManager>` | Creates instance, loads from disk |
| `setApiConfiguration` | `(config: ApiConfiguration): void` | Splits into secrets + settings, writes both caches |
| `getGlobalSettingsKey` | `<K>(key: K): Settings[K]` | Reads with precedence: remote > session > task > global |
| `setGlobalState` | `<K>(key: K, value): void` | Immediate in-memory write, debounced disk write (500ms) |
| `getGlobalSettingsKey('autoApprovalSettings')` | — | Used by tool handlers to check editFiles permission |

**Persistence architecture:**
- In-memory: instant, always used for reads
- Disk: debounced 500ms via `scheduleDebouncedPersistence()`
- Storage path: `process.cwd()/.cline-data/` (in the API server's CWD, not the user's workspace)

**Flaws:** Multi-instance state is not shared. If the API restarts mid-task, state is lost (task orphaned).

---

### `src/core/controller/index.ts`

**Purpose:** Top-level orchestrator — creates tasks, manages lifecycle, holds task lock.  
**Class:** `Controller`

**Key methods:**

| Method | Signature | What it does |
|---|---|---|
| `initTask` | `async initTask(task?, images?, files?, historyItem?, taskSettings?, cwdOverride?): Promise<string>` | Creates and starts a new Task, returns taskId |
| `clearTask` | `async clearTask(): Promise<void>` | Aborts current task, releases lock |
| `task` | property | Current active Task instance (`null` if idle) |

**Side effects of `initTask()`:**
- Sets `this.task`
- Acquires global task lock
- Starts async AI loop (non-blocking)
- Fires remote config fetch (fire-and-forget)

**Flaws:** Task lock not released on exception in `startTask()`. Single global instance.

---

### `src/core/assistant-message/diff.ts`

**Purpose:** Parses and applies SEARCH/REPLACE blocks to file content.  
**Exports:** `constructNewFileContent`, `getLineNumberFromCharIndex`

**`constructNewFileContent` algorithm:**

```
Input:
  diffContent: string (the AI's SEARCH/REPLACE response)
  originalContent: string (current file on disk)
  isFinal: boolean

For each SEARCH/REPLACE block:
  1. Try exact string match in originalContent
  2. Try line-trimmed match (ignores leading/trailing whitespace per line)
  3. Try block-anchor match (first+last line, for blocks >= 3 lines)
  4. Try full-file search from start (last resort)
  5. Throw with detailed error if no match

Apply all replacements to produce newContent.
Return { newContent, matchIndices }
```

**Regex patterns (flexible, not strict):**
- `SEARCH_BLOCK_START_REGEX = /^[-]{3,} SEARCH>?$/`  — matches `--- SEARCH` or `------- SEARCH`
- `SEARCH_BLOCK_END_REGEX = /^[=]{3,}$/`  — matches `===` or `=======`
- `REPLACE_BLOCK_END_REGEX = /^[+]{3,} REPLACE>?$/`  — matches `+++ REPLACE` or `+++++++ REPLACE`
- Also accepts legacy `<<<` and `>>>` variants

**Critical invariant:** After each edit, the AI receives the `finalContent` and must use THAT as the basis for subsequent SEARCH blocks — not the original file. Villa Code sends ONE issue per `initTask()` call, so this is safe as long as the AI doesn't self-chain edits.

**Flaws:**
- Block-anchor fallback can match wrong location in files with repeated patterns (e.g., multiple identical function signatures)
- Error thrown on no-match is returned to the AI as a tool error; weak models may not recover

---

### `src/core/prompts/system-prompt/components/editing_files.ts`

**Purpose:** Injects file-editing instructions into every system prompt.  
**Exports:** `getEditingFilesSection(variant, context): Promise<string>`

**What the injected text tells the AI:**
- DEFAULT to `replace_in_file` for most changes
- Use `write_to_file` only for: new files, near-total rewrites, restructures
- For multiple changes to same file: ONE `replace_in_file` call with multiple SEARCH/REPLACE blocks
- SEARCH blocks must match exactly (including whitespace from auto-formatting)

**Flaw:** `isCliEnvironment` not set for autofix context → auto-formatting section included unnecessarily (~150 tokens wasted per prompt).

---

### `src/core/task/tools/handlers/WriteToFileToolHandler.ts`

**Purpose:** Handles both `write_to_file` and `replace_in_file` tool calls.  
**Class:** `WriteToFileToolHandler`

**Key methods:**

| Method | What it does |
|---|---|
| `handlePartialBlock(block, uiHelpers)` | Streams content to diffViewProvider as tokens arrive |
| `execute(config, block): Promise<ToolResponse>` | Finalizes edit, writes to disk, returns result to AI |

**For `replace_in_file`:**
1. Reads `block.params.diff`
2. Gets current content from `fileReadCache` or disk
3. Calls `constructNewFileContent(diff, current, true)` → throws if SEARCH not found
4. Calls `diffViewProvider.saveChanges()` → `fs.writeFileSync`
5. Returns `finalContent` as tool result

**For `write_to_file`:**
1. Reads `block.params.content` (full file)
2. Calls `diffViewProvider.update(content, true)`
3. Calls `diffViewProvider.saveChanges()` → `fs.writeFileSync`

**Auto-approval path:** Reads `autoApprovalSettings.actions.editFiles === true` → skips user confirmation prompt (Villa Code always sets this to `true`).

---

### `src/core/task/tools/handlers/AttemptCompletionHandler.ts`

**Purpose:** Handles the `attempt_completion` tool — signals the AI considers its task done.  
**Class:** `AttemptCompletionHandler`

**Key methods:**

| Method | What it does |
|---|---|
| `handlePartialBlock(block, uiHelpers)` | Shows streaming completion text in UI |
| `execute(config, block): Promise<ToolResponse>` | Runs completion sequence, waits for user ack |

**Headless deadlock:** The handler awaits user response. In headless mode, no response arrives. Villa Code detects task end via `didCompleteReadingStream` polling before the handler returns. The handler keeps waiting (no timeout), holding the task in a zombie state until the API server restarts or `clearTask()` is called.

**Flaw:** No built-in headless completion detection. The task is never cleanly terminated — it leaks until the Controller is garbage-collected or the server restarts.

---

## Section B: Intentionally Unscanned Files

| Path | Reason |
|---|---|
| `src/core/api/providers/*.ts` (30+ files) | Only `openrouter.ts` is active; all others are bundled but unreachable via current config |
| `src/services/browser/` | Browser automation not used in autofix |
| `src/services/mcp/` | MCP not configured in Villa Code autofix setup |
| `src/core/context/` (all files) | Context management read but not modified |
| `src/integrations/checkpoints/` | Git checkpoint integration not used |
| `src/integrations/terminal/` | Terminal execution not used in autofix |
| `cli/` | Cline's own CLI, unrelated to Villa Code |
| `evals/` | Evaluation framework, not deployed |
| `src/hosts/vscode/` | gRPC VS Code host, replaced by standalone |
| `src/generated/grpc-*/` | gRPC stubs, stubbed out in bundle |
| `src/test/` | Test fixtures |
