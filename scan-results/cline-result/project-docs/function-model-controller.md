# Function Model: `src/core/controller/index.ts`

**Class:** `Controller`  
**Role:** Top-level orchestrator — owns the task lifecycle, task lock, and MCP hub  
**Instantiated by:** `cline-engine.ts` once at boot: `new Controller({ stateManager })`

---

## Architecture

```
Controller
  ├── stateManager: StateManager       (API config, settings, state)
  ├── task: Task | null                (current active task, null when idle)
  ├── mcpHub: McpHub                   (MCP server connections — unused in autofix)
  └── [task lock]                      (prevents concurrent tasks)
```

The Controller is stateful. It holds the active task reference. There is one global Controller instance in Villa Code (singleton in `cline-engine.ts`).

---

## Function Reference

---

### `Controller.initTask(task?, images?, files?, historyItem?, taskSettings?, cwdOverride?)`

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

**What it does (step by step):**

**Step 1 — Remote config fetch (fire-and-forget)**
```typescript
this.fetchAndCacheRemoteConfig()  // non-blocking, result used if it returns before task starts
```
Fetches enterprise policies. Never awaited — just starts in background.

**Step 2 — Cancel any existing task**
```typescript
await this.clearTask()
```
If a task is already running, aborts it and releases the lock. This is why the second call to `initTask()` does NOT run concurrently — the first task is aborted.

**Step 3 — Load task settings**
```typescript
const settings = await this.stateManager.getGlobalSettingsKey('autoApprovalSettings')
// merge with taskSettings argument
```
Villa Code passes `{ backgroundEditEnabled: true, autoApprovalSettings: { actions: { editFiles: true } } }`.

**Step 4 — Set up workspace**
```typescript
const workspaceManager = new WorkspaceRootManager()
await workspaceManager.initialize(cwdOverride)  // uses overriddenWorkspacePaths if set
```
`cwdOverride` is `resolvedRoot` from Villa Code's router. This is how the user's workspace root gets wired into Cline.

**Step 5 — Acquire task lock**
```typescript
const taskLockAcquired = await this.acquireTaskLock()
if (!taskLockAcquired) {
  return this.task!.taskId  // return existing task ID if locked
}
```
If a task lock is already held (from a previous call that hasn't been cleared yet), returns the existing task's ID instead of starting a new one. This is a silent fail — the caller gets back a different task's ID.

**Step 6 — Create Task**
```typescript
this.task = new Task({
  controller: this,
  mcpHub: this.mcpHub,
  cwd: workspaceManager.primaryRoot,
  stateManager: this.stateManager,
  task,        // the prompt string
  historyItem,
  taskId: uuid(),
  taskLockAcquired,
  // ... callbacks, settings ...
})
```

**Step 7 — Start or resume**
```typescript
if (historyItem) {
  await this.task.resumeTaskFromHistory()
} else {
  await this.task.startTask(task, images, files)  // non-blocking async
}
```
`startTask` launches the AI loop asynchronously — `initTask` does NOT wait for the task to finish. It returns immediately with the task ID.

**Step 8 — Return task ID**
```typescript
return this.task.taskId  // UUID string
```

**Inputs:**
| Param | Type | Villa Code passes |
|---|---|---|
| `task` | `string` | The constructed prompt with issue JSON + file content |
| `images` | `string[]` | `undefined` |
| `files` | `string[]` | `undefined` |
| `historyItem` | `HistoryItem` | `undefined` (always new task) |
| `taskSettings` | `Partial<Settings>` | `{ backgroundEditEnabled: true, autoApprovalSettings: { ... } }` |
| `cwdOverride` | `string` | `resolvedRoot` — absolute path to user workspace |

**Returns:** `Promise<string>` — task UUID  
**Side effects:** Creates `this.task`, starts async AI loop, acquires task lock  
**Does NOT block** on task completion — returns immediately after starting  

**Flaw:** If `startTask` throws synchronously before the lock is recorded properly, the lock may never be released. Call `clearTask()` explicitly if error handling is needed.

---

### `Controller.clearTask()`

```typescript
async clearTask(): Promise<void>
```

**What it does:**
1. Calls `this.task.abortTask()` if a task is running
2. Releases the task lock
3. Sets `this.task = null`

**Called by:** `initTask()` at the start of every new task (to clear any previous task).

**Villa Code relevance:** The accept/reject endpoints do NOT call `clearTask()` — they call `releaseTask(taskId)` which removes ownership but does NOT abort the Cline task. The Cline task keeps running (in its completion-wait state) until the next `initTask()` call clears it.

---

### `Controller.task` (property)

```typescript
get task(): Task | null
```

**What it returns:** The currently active `Task` instance, or `null` if no task is running.

**Used by:** Villa Code's `router.ts` status endpoint:
```typescript
const activeTask = controller.task
const isThisTask = activeTask?.taskId === taskId
```

**Important:** A task in completion-wait state (after `attempt_completion` has been called) still appears as `controller.task !== null`. The task is only cleared when `clearTask()` is called or a new `initTask()` runs.

---

## Task Lifecycle via Controller

```
initTask() called
  │
  ├─ clearTask() clears previous (if any)
  ├─ task lock acquired
  ├─ new Task() created
  ├─ startTask() called (non-blocking)
  └─ returns taskId

[async AI loop running in background]
  │
  ├─ tool calls executed (replace_in_file, etc.)
  └─ attempt_completion called
       │
       └─ task enters completion-wait state
            (waits for user click that never comes in headless mode)

[Villa Code polls status endpoint]
  │
  └─ detects didCompleteReadingStream = true
       │
       └─ considers task done
            (Cline task still running/waiting internally)

[next initTask() called]
  │
  └─ clearTask() aborts the waiting task
       └─ lock released, new task starts
```
