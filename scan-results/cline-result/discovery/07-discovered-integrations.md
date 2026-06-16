# 07 — Discovered Integrations: cline-main ↔ Villa Code API

---

## 1. How Villa Code API Connects to cline-main

**Connection type:** Node.js `require()` of a pre-built CJS bundle  
**Bundle path:** `cline-main/cline-main/dist-autofix/autofix-entry.cjs`  
**Loader file:** `apps/api/src/integrations/autofix/cline-engine.ts`

### Boot Sequence (one-time on first request)

```typescript
// cline-engine.ts lines ~65-125
const Module = require('module')
const bundle = Module._load(BUNDLE, module, false)
const { HostProvider, Logger, ClineEndpoint, createStorageContext, StateManager, Controller } = bundle

HostProvider.initialize()                              // stub all VS Code APIs
Logger.subscribe(msg => logger.warn/info(`[cline]`))  // pipe logs to our logger
await ClineEndpoint.initialize(process.cwd())          // set ClineEndpoint config
const storage = createStorageContext({ workspacePath: process.cwd() })
const stateManager = await StateManager.initialize(storage)

// Seed API config from env vars
stateManager.setApiConfiguration({
  apiProvider: process.env.PLATFORM_PROVIDER,       // 'openrouter'
  openRouterApiKey: process.env.PLATFORM_API_KEY,   // sk-or-v1-...
  openRouterModelId: process.env.PLATFORM_MODEL,    // 'deepseek/deepseek-v4-flash'
})

_controller = new Controller({ stateManager })
```

### Per-Task Flow

```typescript
// router.ts: POST /autofix
const controller = await getClineController()        // singleton
setWorkspace(resolvedRoot)                           // override workspace path
controller.stateManager.setGlobalState('yoloModeToggled', true)
// ... set autoApprovalSettings ...
const taskId = await controller.initTask(
  prompt, undefined, undefined, undefined,
  autofixSettings,  // { backgroundEditEnabled, autoApprovalSettings: { editFiles: true } }
  resolvedRoot      // cwdOverride
)
```

---

## 2. Data Exchanged

### Villa Code → cline-main (per task)

| Field | Type | Where set |
|---|---|---|
| `prompt` | string | Built in `router.ts` with issue JSON + file content |
| `resolvedRoot` | string | Absolute path to user's workspace |
| `autofixSettings.autoApprovalSettings.actions.editFiles` | boolean = true | router.ts |
| `yoloModeToggled` | boolean = true | router.ts via `setGlobalState` |
| `PLATFORM_MODEL` | env string | `deepseek/deepseek-v4-flash` (from `.env`) |
| `PLATFORM_API_KEY` | env string | OpenRouter API key |

### cline-main → Villa Code (per task)

| Signal | Mechanism | Where read |
|---|---|---|
| Task ID | `initTask()` return value | router.ts stores in `_taskOwners` map |
| Task running status | `controller.task.taskId === taskId` | status endpoint |
| `isStreaming` | `activeTask.taskState.isStreaming` | status endpoint |
| `didCompleteReadingStream` | `activeTask.taskState.didCompleteReadingStream` | status endpoint |
| `didEditFile` | `activeTask.taskState.didEditFile` | status + diff endpoints |
| Edited file content | reads disk at `path.join(workspaceRoot, filePath)` | diff endpoint |

---

## 3. AI Provider Integration (via cline-main)

**Provider in use:** OpenRouter  
**Model:** `deepseek/deepseek-v4-flash`  
**Protocol:** HTTP streaming (Anthropic messages API format, adapted by OpenRouter provider)  
**Auth:** Bearer token in Authorization header, set from `openRouterApiKey`

The `openrouter.ts` provider handles:
- Streaming response parsing
- Tool call extraction from stream chunks
- Token counting / context window tracking
- Rate limit / error retry (via `retry.ts`)

---

## 4. File System Integration

cline-main writes files to disk directly via `DiffViewProvider.saveChanges()`, which ultimately calls `fs.writeFileSync`. In headless mode:
- No editor diff view is shown (stubbed)
- File write is direct to the absolute path provided
- Villa Code reads the result back via `fs.readFileSync` in the diff endpoint

---

## 5. External Code Usage Map

| External Repo | `cline-main/cline-main/` |
|---|---|
| Source | https://github.com/cline/cline (open source, MIT) |
| Relationship | Manually cloned into monorepo |
| License | Apache-2.0 |
| Usage by Villa Code | Headless autofix engine only |
| Entry consumed | `dist-autofix/autofix-entry.cjs` |
| Feature used | `Controller.initTask()` + file editing tools |
| Unscanned areas | cli/, evals/, docs/, VS Code host, unused AI providers, MCP, browser |

---

## 6. Flaws in the Integration

### FLAW-INT-01 (P1): Singleton Controller — no concurrency

**File:** `apps/api/src/integrations/autofix/cline-engine.ts:28`  
**Finding:** `_controller` is a module-level singleton. Cline acquires a task lock — only one task runs at a time globally. If user A triggers autofix, user B's request will silently receive user A's taskId or hang.  
**Fix:** Either run separate controller instances per user, or queue requests and process serially with proper rejection of concurrent attempts.

### FLAW-INT-02 (P1): Bundle not rebuilt after source changes

**File:** `build-autofix-server.mjs`  
**Finding:** The bundle in `dist-autofix/` is pre-built. Changes to `router.ts` prompt only take effect after the API restarts (nodemon handles this). But changes to Cline source files (`src/`) require manually re-running `node build-autofix-server.mjs` — there is no automated step.  
**Fix:** Add a CI/CD step or `prebuild` hook in `package.json` that rebuilds the bundle before starting the API.

### FLAW-INT-03 (P2): `isCliEnvironment` not set in autofix context

**File:** `src/core/prompts/system-prompt/components/editing_files.ts:84`  
**Finding:** `context.isCliEnvironment` controls whether the auto-formatting section is included. In headless autofix mode, no IDE exists, but `isCliEnvironment` is not set to `true`, so the section is included. This wastes tokens and mentions auto-formatting which cannot happen.  
**Fix:** Pass `isCliEnvironment: true` in the SystemPromptContext when building the prompt for autofix tasks.

### FLAW-INT-04 (P0): Model too weak for surgical SEARCH/REPLACE

**File:** `apps/api/.env:52`  
**Finding:** `PLATFORM_MODEL=deepseek/deepseek-v4-flash`. DeepSeek V4 Flash is a small fast model. The SEARCH/REPLACE block format requires EXACT character-level reproduction of existing code. Small/fast models generate approximate content, causing `constructNewFileContent()` to throw or fall back to block-anchor matching that may match the wrong location.  
**Impact:** File corruption or no-edit timeouts. Confirmed in prior test runs where the wrong lines were replaced.  
**Fix:** Upgrade to a stronger model: `deepseek/deepseek-chat-v3-0324`, `anthropic/claude-3-5-haiku`, or `google/gemini-flash-1.5`. Test SEARCH/REPLACE accuracy on real files before deploying.

### FLAW-INT-05 (P1): Completion-wait deadlock in headless mode

**File:** `src/core/task/tools/handlers/AttemptCompletionHandler.ts`  
**Finding:** `AttemptCompletionHandler` waits for user confirmation after calling `attempt_completion`. In headless mode, no user responds. Villa Code works around this by polling `didCompleteReadingStream` — but if the stream ends before `attempt_completion` is called (e.g., network error, model cuts off), Villa Code's polling times out with no useful error.  
**Fix:** Add a timeout on the task itself within cline-main, or have Villa Code detect `consecutiveMistakeCount >= 3` as an abort condition (already in the status payload but not acted on).
