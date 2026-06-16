# Function Model: `apps/api/src/integrations/autofix/cline-engine.ts`

**Role:** Villa Code's wrapper around the cline-main bundle. Boots the Cline engine once and exposes the singleton Controller.  
**Type:** NOT part of cline-main source. This is Villa Code host code.

---

## Exports

| Export | Type | Purpose |
|---|---|---|
| `getClineController()` | `async () => Controller` | Returns (or boots) the singleton Controller |
| `setWorkspace(path)` | `(absolutePath: string) => void` | Override workspace root before `initTask()` |
| `registerTask(taskId, userId)` | `(string, string) => void` | Record ownership of a task |
| `ownsTask(taskId, userId)` | `(string, string) => boolean` | Verify ownership for sub-routes |
| `releaseTask(taskId)` | `(string) => void` | Remove ownership on accept/reject |

---

## Module-level State

```typescript
let _controller: any = null        // singleton Controller instance
let _hostProvider: any = null      // singleton HostProvider (for setWorkspace)
let _ready = false                 // true after successful boot
let _booting = false               // true during boot (prevents parallel boots)
let _bootCallbacks: Array<...> = [] // queued waiters during boot
const _taskOwners = new Map<string, string>()  // taskId → userId ownership registry
```

---

## Function Reference

---

### `getClineController()`

```typescript
export async function getClineController(): Promise<any>
```

**What it does:**

**Fast path (already booted):**
```typescript
if (_ready) return _controller
```
Returns the cached controller immediately. All subsequent calls after boot hit this path.

**Concurrent boot guard:**
```typescript
if (_booting) {
  return new Promise((resolve, reject) => {
    _bootCallbacks.push((err) => err ? reject(err) : resolve(_controller))
  })
}
_booting = true
```
If boot is in progress, queues the caller and resolves when boot completes.

**Boot sequence (first call only):**

1. Load bundle via Node's module loader:
   ```typescript
   const Module = require('module')
   const bundle = Module._load(BUNDLE, module, false)
   const { HostProvider, Logger, ClineEndpoint, createStorageContext, StateManager, Controller } = bundle
   ```
   `Module._load` bypasses ts-node's TypeScript compilation hook, loading the pre-built CJS directly.

2. Initialize HostProvider:
   ```typescript
   HostProvider.initialize()
   ```

3. Pipe Cline logs to Villa Code's logger:
   ```typescript
   Logger.subscribe((msg: string) => {
     if (msg.startsWith('ERROR') || msg.startsWith('WARN')) logger.warn(`[cline] ${msg}`)
     else logger.info(`[cline] ${msg}`)
   })
   ```

4. Initialize ClineEndpoint:
   ```typescript
   await ClineEndpoint.initialize(process.cwd())
   ```

5. Create storage context:
   ```typescript
   const storage = createStorageContext({ workspacePath: process.cwd() })
   const stateManager = await StateManager.initialize(storage)
   ```

6. Seed API config from env vars:
   ```typescript
   const provider = process.env.PLATFORM_PROVIDER || 'openrouter'
   const apiKey = process.env.PLATFORM_API_KEY || ''
   const model = process.env.PLATFORM_MODEL || 'deepseek/deepseek-v4-flash'
   const apiConfig = { apiProvider: provider }
   if (provider === 'openrouter') {
     apiConfig.openRouterApiKey = apiKey
     apiConfig.openRouterModelId = model
   } else {
     apiConfig.apiKey = apiKey
     apiConfig.apiModelId = model
   }
   stateManager.setApiConfiguration(apiConfig)
   ```

7. Create Controller:
   ```typescript
   _controller = new Controller({ stateManager })
   _ready = true
   _bootCallbacks.forEach(cb => cb())
   ```

**Error path:**
```typescript
} catch (err) {
  _booting = false      // CRITICAL: reset so next call can retry
  _bootCallbacks = []   // Clear pending waiters
  _bootCallbacks.forEach(cb => cb(err))
  throw err
}
```
Without the `_booting = false` reset, a failed boot would leave all subsequent callers hanging forever (they'd add to `_bootCallbacks` but no one would ever call them).

**Returns:** `Promise<Controller>` — the singleton controller

---

### `setWorkspace(absolutePath)`

```typescript
export function setWorkspace(absolutePath: string): void
```

**What it does:**  
Calls `HostProvider.overrideWorkspacePaths([absolutePath])`.

**If bundle not yet loaded:**
```typescript
const { HostProvider } = require(BUNDLE)
HostProvider.overrideWorkspacePaths([absolutePath])
_hostProvider = HostProvider
```
Can be called before `getClineController()` completes — loads just the HostProvider from the bundle to set the path.

**Called by:** `router.ts` on every `POST /autofix` before `initTask()`.

**Why this matters:** Without calling this, Cline resolves all file paths relative to `process.cwd()` (the API server directory) rather than the user's project directory.

---

### `registerTask(taskId, userId)`

```typescript
export function registerTask(taskId: string, userId: string): void
```

**What it does:**  
`_taskOwners.set(taskId, userId)`

**Called by:** `router.ts` immediately after `controller.initTask()` returns the taskId.

**Purpose (S-17 security):** Prevents user A from calling `accept/reject` on user B's task. Every sub-route checks `ownsTask(taskId, req.user.id)` before proceeding.

**Flaw:** The map grows indefinitely until `releaseTask` is called. If accept/reject endpoints are never called (task times out), the entry leaks. No TTL or max-size guard.

---

### `ownsTask(taskId, userId)`

```typescript
export function ownsTask(taskId: string, userId: string): boolean
```

**What it does:**  
`return _taskOwners.get(taskId) === userId`

**Returns:**  
- `true` if `taskId` was registered with this `userId`
- `false` if task unknown OR different owner

**Used by:** Every sub-route (`status`, `diff`, `snapshot`, `accept`, `reject`) as the first auth check after `authenticate` middleware.

---

### `releaseTask(taskId)`

```typescript
export function releaseTask(taskId: string): void
```

**What it does:**  
`_taskOwners.delete(taskId)`

**Called by:** `accept` and `reject` endpoints in `router.ts` after the task lifecycle is complete.

**NOT called by:** The `status` endpoint (task is still in progress when status is polled). If a task times out without accept/reject, the entry leaks.

---

## Boot Path Diagram

```
First call to getClineController()
  │
  ├─ _booting = true
  ├─ Module._load('dist-autofix/autofix-entry.cjs')
  │   → returns { HostProvider, Logger, ClineEndpoint, createStorageContext, StateManager, Controller }
  ├─ HostProvider.initialize()
  ├─ Logger.subscribe(...)
  ├─ await ClineEndpoint.initialize(process.cwd())
  ├─ const storage = createStorageContext(...)
  ├─ const stateManager = await StateManager.initialize(storage)
  ├─ stateManager.setApiConfiguration({ provider, apiKey, model from env })
  ├─ _controller = new Controller({ stateManager })
  ├─ _ready = true
  └─ return _controller

Subsequent calls (fast path):
  if (_ready) return _controller  ← immediate, no async
```

---

## Constants

```typescript
const BUNDLE = path.resolve(
  __dirname, '..', '..', '..', '..', '..',
  'cline-main', 'cline-main', 'dist-autofix', 'autofix-entry.cjs'
)
```

The BUNDLE path resolves relative to `apps/api/src/integrations/autofix/cline-engine.ts` up 5 directories to the monorepo root, then into `cline-main/cline-main/dist-autofix/`. If this path is wrong (e.g., on a different deployment structure), the server fails to boot with `Bundle not found at ...` error.

---

## Flaws

| Flaw | Severity | Detail |
|---|---|---|
| Singleton controller — one task at a time globally | P1 | Second user's `initTask()` aborts first user's task |
| `_taskOwners` map leaks on timeout | P2 | No TTL; entries accumulate if accept/reject never called |
| `PLATFORM_MODEL=deepseek/deepseek-v4-flash` default | P0 | Weak model baked as fallback; changing env requires restart |
| Bundle path hardcoded relative to file | P2 | Breaks if project structure changes |
| `_hostProvider` set differently in setWorkspace vs boot | P2 | Two code paths can set `_hostProvider`; should be unified |
