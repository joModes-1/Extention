# Function Model: `src/core/task/tools/handlers/WriteToFileToolHandler.ts`

**Class:** `WriteToFileToolHandler`  
**Implements:** `IFullyManagedTool`  
**Tools handled:** `write_to_file`, `replace_in_file`, `new_rule`  
**Role:** Receives tool call from the AI task loop → validates → applies edit → writes to disk → returns result to AI

---

## Architecture

This handler is called in two phases for every file edit:

```
Phase 1: handlePartialBlock()  — called repeatedly during AI streaming
  Purpose: stream partial content to the diff view (UI preview) as tokens arrive
  Writes: nothing to disk yet — only to diffViewProvider (UI layer)

Phase 2: execute()             — called once when the full tool call is received
  Purpose: finalize the edit, apply to disk, handle approval
  Writes: final file content to disk via diffViewProvider.saveChanges()
```

In headless mode, Phase 1's diff-view operations are no-ops (the host provider stubs them). Phase 2 still writes to disk via `fs.writeFileSync`.

---

## Function Reference

---

### `handlePartialBlock(block, uiHelpers)`

```typescript
async handlePartialBlock(block: ToolUse, uiHelpers: StronglyTypedUIHelpers): Promise<void>
```

**What it does (streaming phase):**

1. **Early return if insufficient data:** If `block.params.path` AND (`block.params.content` or `block.params.diff`) are not yet in the stream, returns immediately.

2. **Validate and prepare:** Calls `validateAndPrepareFileOperation()` which:
   - Resolves path relative to workspace
   - Checks `.clineignore` rules
   - Calls `constructNewFileContent(diff, original, false)` for streaming partial result

3. **Show UI message:** Builds `ClineSayTool` message with `tool: "editedExistingFile" | "newFileCreated"` and line numbers.

4. **Auto-approval check:**
   - Auto-approved → `say("tool", message)` (informational display)
   - Manual → `ask("tool", message)` (waits for user click)

5. **Open diff view (first time only):**
   ```typescript
   if (!config.services.diffViewProvider.isEditing) {
     await config.services.diffViewProvider.open(absolutePath, { displayPath: relPath })
   }
   ```

6. **Stream content:**
   ```typescript
   await config.services.diffViewProvider.update(newContent, false)  // false = not final
   ```

**In headless mode:** Steps 3-6 are all no-ops (stubbed host). The only real work is the validation and partial diff construction. No disk writes.

**Inputs:**
- `block.params.path` — relative file path
- `block.params.diff` — partial SEARCH/REPLACE content (for `replace_in_file`)
- `block.params.content` — partial file content (for `write_to_file`)

---

### `execute(config, block)`

```typescript
async execute(config: TaskConfig, block: ToolUse): Promise<ToolResponse>
```

**What it does (final execution phase):**

**Step 1 — Parameter validation:**
- Missing `path` → error, increment `consecutiveMistakeCount`, return tool error
- `replace_in_file` missing `diff` → error
- `write_to_file` missing `content` → context-aware error (if high token usage, different message)
- All validation errors return `formatResponse.toolError(...)` which the AI sees as a tool failure

**Step 2 — Validate and prepare:**
Calls `validateAndPrepareFileOperation()` to get `{ relPath, absolutePath, fileExists, diff, content, newContent, matchIndices }`.

**Step 3 — Finalize diff view:**
```typescript
await config.services.diffViewProvider.update(newContent, true)  // true = finalize
await setTimeoutPromise(300)  // wait for diff view to settle
await config.services.diffViewProvider.scrollToFirstDiff()
```

**Step 4 — Approval:**

**Auto-approved path** (`editFiles: true` — Villa Code always uses this):
```typescript
// Remove manual ask message if present
await config.callbacks.removeLastPartialMessageIfExistsWithType("ask", "tool")
await config.callbacks.say("tool", completeMessage, ...)
// Telemetry
telemetryService.captureToolUsage(...)
captureAccepted({ ... })
// Wait for diagnostics
await setTimeoutPromise(3_500)  // 3.5 second wait for IDE diagnostics
```

**Manual approval path** (not used by Villa Code):
- Shows notification: `"Cline wants to edit file.ts"`
- Calls `config.callbacks.ask("tool", message, false)` → blocks until user clicks
- On rejection: reverts changes, returns denial message
- On approval: continues

**Step 5 — PreToolUse hook:**
```typescript
await ToolHookUtils.runPreToolUseIfEnabled(config, block)
```
Runs any configured `PreToolUse` hooks. None configured in Villa Code.

**Step 6 — Mark file as edited:**
```typescript
config.services.fileContextTracker.markFileAsEditedByCline(relPath)
```

**Step 7 — Save to disk:**
```typescript
const { newProblemsMessage, userEdits, autoFormattingEdits, finalContent } =
  await config.services.diffViewProvider.saveChanges()
```
This is the actual disk write — `fs.writeFileSync(absolutePath, newContent)` happens inside `saveChanges()`.

**Guard: `finalContent` undefined check:**
```typescript
if (finalContent === undefined) {
  throw new Error(`File save did not persist for ${relPath}: saveChanges() returned undefined finalContent.`)
}
```

**Step 8 — Post-save state updates:**
```typescript
config.taskState.consecutiveMistakeCount = 0        // reset error counter on success
config.taskState.didEditFile = true                  // signals to status polling
config.taskState.fileReadCache.delete(absolutePath)  // invalidate read cache
await config.services.fileContextTracker.trackFileContext(relPath, "cline_edited")
await config.services.diffViewProvider.reset()       // clear diff view
```

**Step 9 — Handle user edits (if any):**
If the user edited the file in the diff view before approving, `userEdits` contains a patch of their changes. Returns `fileEditWithUserChanges(...)` so the AI knows the final content differs from what it wrote.

**Step 10 — Return to AI:**
```typescript
return formatResponse.fileEditWithoutUserChanges(relPath, autoFormattingEdits, finalContent, newProblemsMessage)
```
This string becomes the tool result in the AI's next message. It contains the `finalContent` so the AI knows exactly what's on disk and can write correct SEARCH blocks for subsequent edits.

**Returns:** `ToolResponse` — a string or array of content blocks containing the final file state

---

### `validateAndPrepareFileOperation(config, block, relPath, diff?, content?)`

```typescript
async validateAndPrepareFileOperation(
  config: TaskConfig,
  block: ToolUse,
  relPath: string,
  diff?: string,
  content?: string
): Promise<ValidationResult | undefined>
```

**What it does:**

1. **Resolve path:**
   ```typescript
   const pathResult = resolveWorkspacePath(config, relPath, ...)
   ```
   Handles multi-workspace hints; falls back to `path.resolve(config.cwd, relPath)`.

2. **Check `.clineignore`:**
   ```typescript
   const accessValidation = this.validator.checkClineIgnorePath(resolvedPath)
   ```
   If the file is in `.clineignore`, shows `clineignore_error` and returns `undefined`.

3. **Check file existence:**
   ```typescript
   fileExists = await fileExistsAtPath(absolutePath)
   config.services.diffViewProvider.editType = fileExists ? 'modify' : 'create'
   ```

4. **Apply model-specific content fixes:**
   ```typescript
   diff = applyModelContentFixes(diff, config.api.getModel().id, resolvedPath)
   ```
   DeepSeek models sometimes output unescaped HTML entities in diffs (`&lt;`, `&gt;`). `applyModelContentFixes` normalizes these before passing to `constructNewFileContent`.

5. **Open diff view if not open:**
   ```typescript
   if (!config.services.diffViewProvider.isEditing) {
     await config.services.diffViewProvider.open(absolutePath, ...)
   }
   ```

6. **Construct new content:**
   ```typescript
   const result = await constructNewFileContent(diff, originalContent, !block.partial)
   newContent = result.newContent
   matchIndices = result.matchIndices
   ```

7. **Return:**
   ```typescript
   { relPath, absolutePath, fileExists, diff, content, newContent, workspaceContext, matchIndices }
   ```

**Returns `undefined` if:** `.clineignore` blocks the path. In that case, a tool error has already been pushed to `userMessageContent`.

---

## Error Handling Matrix

| Error | What happens | AI gets |
|---|---|---|
| Missing `path` param | `consecutiveMistakeCount++`, return tool error | `"Missing required parameter: path"` |
| Missing `diff` param (replace_in_file) | `consecutiveMistakeCount++`, return tool error | `"Missing required parameter: diff"` |
| Missing `content` param (write_to_file) | context-aware error message | Progressive hint based on token usage |
| Path in `.clineignore` | `clineignore_error` message, return `undefined` | `"Access blocked by clineignore rules"` |
| SEARCH block no match | caught from `constructNewFileContent`, rethrown | `"The SEARCH block: ... does not match anything"` |
| `finalContent === undefined` | throws, caught by outer try/catch | logged, file reverted |
| User rejects edit | revert, return denial string | `"The user denied this operation."` |
| Any other error | log, `revertChanges()`, `reset()`, rethrow | propagated up the task loop |

---

## Key State Mutations

| What changes | When |
|---|---|
| `config.taskState.consecutiveMistakeCount++` | On param validation failure |
| `config.taskState.consecutiveMistakeCount = 0` | On successful file save |
| `config.taskState.didEditFile = true` | On successful file save |
| `config.taskState.fileReadCache.delete(path)` | On successful file save |
| `config.taskState.didRejectTool = true` | When user rejects |
| File on disk | Via `diffViewProvider.saveChanges()` |
