# 05 — Discovered Business Logic: cline-main Autofix Engine

**Scope:** Core autofix data flow — from `initTask()` through file edit to `attempt_completion`.

---

## 1. The Autofix Loop (End-to-End)

```
Villa Code API (router.ts)
  │
  ├─ 1. GET file content from disk (safeReadFile)
  ├─ 2. Build prompt with issue JSON + file content
  ├─ 3. Call controller.initTask(prompt, ..., autofixSettings, resolvedRoot)
  │
  │   Controller.initTask()
  │     ├─ Clears previous task
  │     ├─ Loads autofix settings (editFiles: true)
  │     ├─ Sets workspace root via WorkspaceRootManager
  │     ├─ Acquires task lock (prevents concurrent runs)
  │     ├─ Creates new Task(prompt, ...)
  │     └─ Calls Task.startTask(prompt)
  │
  │   Task.initiateTaskLoop()
  │     ├─ Builds system prompt (all components including editing_files)
  │     ├─ Calls api.createMessage(systemPrompt, [userMsg])
  │     │   └─ Streams AI response tokens
  │     ├─ Parses streaming response for tool calls
  │     └─ Routes each tool call to its handler
  │
  │   WriteToFileToolHandler (for replace_in_file / write_to_file)
  │     ├─ handlePartialBlock(): streams partial content to diffViewProvider
  │     └─ execute():
  │         ├─ Checks auto-approval (editFiles flag)
  │         ├─ Calls constructNewFileContent(diff, originalContent) [for replace_in_file]
  │         ├─ Calls diffViewProvider.saveChanges() → writes to disk
  │         └─ Returns finalContent to AI as tool result
  │
  │   AttemptCompletionHandler
  │     ├─ Called when AI signals done
  │     ├─ Runs TaskComplete hooks
  │     └─ Task ends
  │
  └─ 4. Returns taskId immediately (async — task runs in background)
```

---

## 2. Key Functions

### `Controller.initTask()` — `src/core/controller/index.ts`

**Signature:**
```typescript
async initTask(
  task?: string,
  images?: string[],
  files?: string[],
  historyItem?: HistoryItem,
  taskSettings?: Partial<Settings>,
  cwdOverride?: string,
): Promise<string>
```

**What it does:**
1. Fires remote config fetch (fire-and-forget — enterprise policies)
2. Cancels any running task (`clearTask()`)
3. Merges `taskSettings` (Villa Code passes `{ backgroundEditEnabled, autoApprovalSettings }`)
4. Initializes WorkspaceRootManager with `cwdOverride` (Villa Code passes `resolvedRoot`)
5. Acquires task lock — if locked, returns early with existing taskId
6. Creates `new Task({ cwd, stateManager, task, ... })`
7. Calls `task.startTask(task, images, files)` (non-blocking)
8. Returns `task.taskId` (UUID)

**Side effects:** Sets `this.task`, acquires global task lock, starts async AI loop.

**Risk:** Single global Controller — only ONE task can run at a time across all API users.

---

### `StateManager.setApiConfiguration()` — `src/core/storage/StateManager.ts`

**Signature:**
```typescript
setApiConfiguration(apiConfiguration: ApiConfiguration): void
```

**What it does:**
- Splits config keys into secrets (API keys) vs settings
- Writes secrets via `setSecretsBatch()` → in-memory + debounced disk
- Writes settings via `setGlobalStateBatch()` → in-memory + debounced disk
- 500ms debounce on all disk writes

**Called by:** `cline-engine.ts` once during boot with provider/key/model from env vars.

---

### `StateManager.getGlobalSettingsKey()` — `src/core/storage/StateManager.ts`

**Signature:**
```typescript
getGlobalSettingsKey<K extends keyof Settings>(key: K): Settings[K]
```

**Precedence (highest to lowest):**
1. Remote config (enterprise policies)
2. Session override (CLI `--yolo` flags)
3. Task-specific settings (what Villa Code passes as `taskSettings`)
4. Global settings (disk-persisted defaults)

**Used to read:** `autoApprovalSettings`, `yoloModeToggled`, model config.

---

### `StateManager.setGlobalState()` — `src/core/storage/StateManager.ts`

**Signature:**
```typescript
setGlobalState<K extends keyof GlobalStateAndSettings>(key: K, value: ...): void
```

**Villa Code uses this to set `yoloModeToggled = true`**, which bypasses path-based auto-approval checks (`shouldAutoApproveToolWithPath` returns true unconditionally when yoloMode is on).

---

### `HostProvider.initialize()` — `src/hosts/host-provider-standalone.ts`

**Signature:** `static initialize(..._args: any[]): void`

**What it does:** Creates singleton HostProvider instance. All VS Code APIs (workspace, window, diff view) are stubbed as no-ops or return empty values.

**Key stubs:**
- `workspace.getWorkspacePaths()` → returns `overriddenWorkspacePaths ?? [process.cwd()]`
- `diff.showDiff()` → no-op (no IDE to render diffs)
- `diff.saveDocument()` → no-op (writes happen via `fs.writeFileSync` in DiffViewProvider)
- `window.showMessage()` → no-op

---

### `HostProvider.overrideWorkspacePaths()` — `src/hosts/host-provider-standalone.ts`

**Signature:** `static overrideWorkspacePaths(paths: string[] | null): void`

**What it does:** Sets `HostProvider.overriddenWorkspacePaths`. Used by Villa Code to tell Cline where the user's workspace is, so `replace_in_file` resolves relative paths correctly.

**Called from:** `cline-engine.ts` → `setWorkspace(resolvedRoot)` before `initTask()`.

---

### `constructNewFileContent()` — `src/core/assistant-message/diff.ts`

**Signature:**
```typescript
function constructNewFileContent(
  diffContent: string,
  originalContent: string,
  isFinal: boolean,
  version?: 'v1' | 'v2'
): { newContent: string; matchIndices: number[] }
```

**What it does:** Parses `------- SEARCH / ======= / +++++++ REPLACE` blocks from the AI's response and applies them to `originalContent`.

**Match strategy (cascading fallbacks):**
1. **Exact match** — `originalContent.indexOf(searchContent)`
2. **Line-trimmed match** — compare line-by-line ignoring leading/trailing whitespace
3. **Block anchor match** — match first + last line of block (3+ line blocks only)
4. **Full file search from start** — last resort
5. **Throw** if no match found → AI gets error, may retry

**Critical invariant:** SEARCH blocks must match the file content EXACTLY as it appears on disk after the previous edit. If the AI uses stale line numbers or outdated content, matching fails.

**Multiple blocks:** Processed sequentially. If block 1 changes lines 10-15 and block 2 tries to match lines 13-18, block 2 uses the updated content — not the original. This is safe for single calls; dangerous for sequential separate calls.

---

### `WriteToFileToolHandler.execute()` — `src/core/task/tools/handlers/WriteToFileToolHandler.ts`

**What it does (for `replace_in_file`):**
1. Reads `params.diff` (the SEARCH/REPLACE blocks)
2. Reads current file content from disk
3. Calls `constructNewFileContent(diff, currentContent, true)`
4. Calls `diffViewProvider.saveChanges()` → writes `newContent` to disk via `fs.writeFileSync`
5. Marks file as edited: `fileContextTracker.markFileAsEditedByCline(relPath)`
6. Clears read cache: `fileReadCache.delete(absolutePath.toLowerCase())`
7. Returns `finalContent` to AI so it has the updated file for further operations

**For `write_to_file`:** Uses `params.content` directly instead of diff — writes whole file.

**Auto-approval:** Reads `autoApprovalSettings.actions.editFiles`. Villa Code sets this to `true`, so no user confirmation prompt is shown.

---

### `AttemptCompletionHandler.execute()` — `src/core/task/tools/handlers/AttemptCompletionHandler.ts`

**What it does:**
1. Validates `result` param is present
2. If `doubleCheckCompletion` is enabled: asks AI to re-verify first (not enabled in Villa Code's config)
3. Runs `PreToolUseHook` (none configured in Villa Code)
4. Emits `completion_result` message
5. Runs `TaskComplete` hook
6. Waits for user response (in headless mode: no user = no response → task stays in "awaiting" state)

**Headless problem:** In VS Code, a human clicks "Start New Task". In headless mode, no one clicks — the task hangs in the completion-wait state. Villa Code's API polls `taskState.didCompleteReadingStream` to detect when streaming ends, then considers the task done WITHOUT waiting for the completion ack.

---

### `getEditingFilesSection()` — `src/core/prompts/system-prompt/components/editing_files.ts`

**Signature:**
```typescript
async function getEditingFilesSection(variant: PromptVariant, context: SystemPromptContext): Promise<string>
```

**What it injects into every system prompt:**
- Instructions to DEFAULT to `replace_in_file` for most edits
- Instructions to use `write_to_file` ONLY for new files, boilerplate, or near-total rewrites
- Workflow tip: prefer ONE `replace_in_file` call with multiple SEARCH/REPLACE blocks over multiple calls

**CLI note:** The `AUTO_FORMATTING_SECTION` is omitted when `context.isCliEnvironment = true`. In headless/autofix mode this variable is NOT set, so the auto-formatting section IS included — but irrelevant since there is no IDE.

---

## 3. State Machine: Task Lifecycle

```
IDLE
  │
  ├── initTask() called
  │
BOOTING
  │
  ├── Task created, lock acquired
  │
STREAMING
  │  (AI generates response tokens)
  │  (tool calls intercepted and executed)
  │
  ├── replace_in_file / write_to_file executed → file written to disk
  │
AWAITING_COMPLETION
  │  (attempt_completion called by AI)
  │  (Villa Code polls didCompleteReadingStream)
  │
  ├── Villa Code detects stream done → considers task complete
  │
IDLE (task released, lock freed)
```

**Valid transitions:** IDLE → BOOTING → STREAMING → AWAITING_COMPLETION → IDLE  
**Invalid:** Cannot have two tasks in STREAMING simultaneously (global lock).

---

## 4. Business Rules Found in Code

| Rule | Location | Enforcement |
|---|---|---|
| Only one task at a time globally | `controller/index.ts` task lock | Hard — second `initTask()` returns existing taskId |
| File must stay within workspace root | `router.ts` `assertWithinRoot()` | Hard — throws on path traversal |
| yoloMode required for headless approval | `StateManager` precedence | Soft — set by Villa Code before initTask |
| SEARCH block must match file content exactly | `diff.ts` cascade | Hard — throws error if no match |
| Auto-formatting section skipped in CLI | `editing_files.ts:84` | `context.isCliEnvironment` flag |
| `@/utils/path` must be imported first | `autofix-entry.ts:10` comment | Hard — `toPosix()` throws if not registered |
