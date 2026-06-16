# Function Model: `apps/api/src/integrations/autofix/router.ts`

**Role:** HTTP route handlers for the autofix API. Builds prompts, initiates Cline tasks, manages snapshots, and provides diff/accept/reject lifecycle.  
**Type:** Villa Code host code (NOT part of cline-main).  
**Mounted at:** `/api/v1/autofix` (or equivalent prefix in `server.ts`)

---

## Exports

Single default export: `router` (Express Router)

---

## Route Reference

---

### `POST /autofix` — Start an autofix task

**Auth:** `authenticate` (JWT required)  
**Rate limit:** None (FLAW — see SEC-C-02)  
**Body:**
```typescript
{
  workspaceRoot: string,  // absolute path to user's project
  issue: {
    file: string,         // relative path to file (e.g., "src/utils/helper.js")
    message: string,      // description of the issue
    line?: number,
    column?: number,
    suggestedFix?: {
      replacement?: string
    }
  }
}
```

**Handler logic (step by step):**

**Step 1 — Validate required fields:**
```typescript
if (!workspaceRoot || !issue?.file || !issue?.message) {
  res.status(400).json({ success: false, error: 'Missing required fields: workspaceRoot, issue.file, issue.message' })
}
```

**Step 2 — Path traversal guard:**
```typescript
const resolvedRoot = path.resolve(workspaceRoot)
const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE
if (allowedBase) {
  assertWithinRoot(resolvedRoot, allowedBase, 'workspaceRoot')
}
const issueFilePath = normalizePath(issue.file)
const absoluteFile = path.join(resolvedRoot, issueFilePath)
assertWithinRoot(absoluteFile, resolvedRoot, 'issue.file')
```
`AUTOFIX_WORKSPACE_BASE` check is skipped if env var not set — **FLAW SEC-C-03**.

**Step 3 — Read file content:**
```typescript
const fileContent = safeReadFile(absoluteFile)  // returns '' on ENOENT
```

**Step 4 — Short-circuit if already fixed:**
```typescript
if (fileContent.includes(suggestedReplacement)) {
  res.json({ success: true, data: { alreadyResolved: true, ... } })
  return
}
```
If `issue.suggestedFix.replacement` is already in the file, skip the AI call entirely.

**Step 5 — Boot Cline:**
```typescript
const controller = await getClineController()
setWorkspace(resolvedRoot)
```

**Step 6 — Enable yolo mode:**
```typescript
try {
  controller.stateManager.setGlobalState('yoloModeToggled', true)
} catch {
  try {
    controller.stateManager.dispatch({ type: 'SET_GLOBAL_STATE', key: 'yoloModeToggled', value: true })
  } catch {
    logger.warn('[autofix] Could not set yoloModeToggled')
  }
}
```
Two-try pattern: tries `setGlobalState` first, falls back to `dispatch` if the StateManager API differs between versions.

**Step 7 — Set auto-approval settings:**
```typescript
const existingAutoApproval = controller.stateManager.getGlobalSettingsKey('autoApprovalSettings') || {}
const autofixSettings = {
  backgroundEditEnabled: true,
  autoApprovalSettings: {
    ...existingAutoApproval,
    actions: {
      ...(existingAutoApproval.actions || {}),
      editFiles: true,
      editFilesExternally: false,
    }
  }
}
```
Spreads existing settings to preserve required fields (`enabled`, `version`, etc.), only overrides `editFiles`.

**Step 8 — Build prompt:**
```typescript
const isNewOrEmpty = fileContent.trim().length === 0
const editGuidance = isNewOrEmpty
  ? `The file is empty or new — use the write_to_file tool to create it.`
  : `Use the replace_in_file tool with a focused SEARCH/REPLACE block that changes ONLY the lines needed for this fix. Do NOT rewrite the whole file. Preserve every other line exactly — do not refactor, reformat, reorder, remove comments, or touch unrelated code.`

const prompt =
  `You are an AI code fixer working inside an existing repository. Apply exactly ONE minimal, targeted fix for the issue below, then call attempt_completion.\n\n` +
  `${editGuidance}\n\n` +
  `Issue (JSON):\n${JSON.stringify(issue, null, 2)}\n\n` +
  `File path (relative to workspace root): ${issueFilePath}\n\n` +
  `Current file content:\n\n\`\`\`\n${fileContent}\n\`\`\`\n\n` +
  `Make the minimal edit now using the appropriate tool, preserving all unrelated code.`
```

**Step 9 — Start Cline task:**
```typescript
const taskId = await controller.initTask(
  prompt, undefined, undefined, undefined,
  autofixSettings,
  resolvedRoot
)
registerTask(taskId, req.user!.id)
```

**Step 10 — Save snapshot for diff/reject:**
```typescript
const workspaceId = Buffer.from(resolvedRoot).toString('base64').slice(0, 16)
const snapshotKey = makeKey(workspaceId, taskId, issueFilePath)
setSnapshot(snapshotKey, { filePath: issueFilePath, before: fileContent })
```

**Response:**
```json
{ "success": true, "data": { "taskId": "uuid", "workspaceId": "base64-16" } }
```

---

### `GET /autofix/:taskId/status` — Poll task status

**Auth:** `authenticate`  
**Params:** `:taskId`  
**Access control:** `ownsTask(taskId, req.user.id)` → 403 if not owner

**Logic:**
```typescript
const activeTask = controller.task
const isThisTask = activeTask?.taskId === taskId
const clineMessages = isThisTask ? activeTask.clineMessages ?? [] : []
const lastMessages = clineMessages.slice(-10).map(m => ({
  role: m.type,
  text: m.text?.slice(0, 300),
  ts: m.ts,
}))
```

**Response:**
```json
{
  "success": true,
  "data": {
    "taskId": "uuid",
    "isActive": true,
    "isStreaming": false,
    "didEditFile": true,
    "didFinishStream": true,
    "consecutiveMistakeCount": 0,
    "lastMessages": [...]
  }
}
```

**Key fields for polling:**
- `didFinishStream` (`didCompleteReadingStream`) — `true` when streaming ended
- `didEditFile` — `true` when a file was written
- `consecutiveMistakeCount` — if >= 3, task is stuck; abort

---

### `GET /autofix/:taskId/diff` — Get before/after diff

**Auth:** `authenticate`  
**Query params:** `workspaceId`, `file`, `workspaceRoot`  
**Access control:** `ownsTask` check

**Logic:**
1. Reads `before` from snapshot store
2. Reads `after` from disk: `safeReadFile(path.join(workspaceRoot, filePath))`
3. If `before !== after`, computes unified diff using the `diff` package from cline-main's `node_modules`
4. Returns JSON or plain text (based on `Accept` header)

**Response (JSON):**
```json
{
  "success": true,
  "data": {
    "filePath": "src/utils/helper.js",
    "diff": "--- before\n+++ after\n@@ ... @@",
    "hasChanges": true,
    "beforeLength": 1024,
    "afterLength": 1026,
    "taskRunning": false,
    "didEditFile": true
  }
}
```

**Fallback diff:** If the `diff` npm package can't be loaded from cline-main's node_modules, produces a naive before/after format (every line prefixed `-` or `+`).

---

### `GET /autofix/:taskId/snapshot` — Get original file content

**Auth:** `authenticate`  
**Query params:** `workspaceId`, `file`  
**Access control:** `ownsTask` check

**Returns:**
```json
{
  "success": true,
  "data": {
    "filePath": "src/utils/helper.js",
    "originalContent": "..."
  }
}
```

---

### `POST /autofix/:taskId/accept` — Keep the changes

**Auth:** `authenticate`  
**Query/body params:** `workspaceId`, `file`  
**Access control:** `ownsTask` check

**Logic:**
```typescript
deleteSnapshot(snapshotKey)   // clear the original content snapshot
releaseTask(taskId)           // remove ownership from _taskOwners map
```

Does NOT abort the Cline task. The task remains in completion-wait state until the next `initTask()`.

**Response:** `{ "success": true, "data": { "accepted": true } }`

---

### `POST /autofix/:taskId/reject` — Restore original

**Auth:** `authenticate`  
**Query/body params:** `workspaceId`, `file`, `workspaceRoot`  
**Access control:** `ownsTask` check

**Logic:**
```typescript
const snapshot = getSnapshot(snapshotKey)
assertWithinRoot(absoluteFile, resolvedRoot, 'file')  // path traversal guard
fs.writeFileSync(absoluteFile, snapshot.before, 'utf-8')  // restore original
deleteSnapshot(snapshotKey)
releaseTask(taskId)
```

**Response:** `{ "success": true, "data": { "rejected": true } }`

---

## Helper Functions

---

### `normalizePath(p)`

```typescript
function normalizePath(p: string): string
```

**What it does:**
1. Converts backslashes to forward slashes
2. Strips leading `./` and leading `/`
3. Splits on `/`, filters out empty segments and `..` components
4. Rejoins with `/`

**Purpose:** Prevents path traversal via `issue.file = "../../etc/passwd"`.

**Returns:** Clean relative path, e.g., `"src/utils/helper.js"`

---

### `assertWithinRoot(absolutePath, expectedRoot, label)`

```typescript
function assertWithinRoot(absolutePath: string, expectedRoot: string, label: string): void
```

**What it does:**
```typescript
const root = path.resolve(expectedRoot) + path.sep
const resolved = path.resolve(absolutePath)
if (!resolved.startsWith(root) && resolved !== path.resolve(expectedRoot)) {
  throw new Error(`Path traversal blocked: ${label} escapes workspace root`)
}
```

**Throws:** `Error` with descriptive message if the path escapes the root. Caught by the Express error handler and returned as HTTP 500.

**Flaw:** Should return 400 (client error) not 500. The error is a malicious/malformed client request, not a server error.

---

### `safeReadFile(absolutePath)`

```typescript
function safeReadFile(absolutePath: string): string
```

Returns `fs.readFileSync(absolutePath, 'utf-8')` or `''` on any error (ENOENT, EACCES, etc.). Never throws.

---

### `safeWriteFile(absolutePath, content)`

```typescript
function safeWriteFile(absolutePath: string, content: string): boolean
```

Returns `true` on success, `false` on error. Used by `reject` endpoint to restore the original file.
