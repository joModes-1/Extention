# Autofix Pipeline Handoff — Complete Context for New AI Session

## What This Is

We are building an AI-powered autofix pipeline that:
1. Validates code and finds issues
2. Sends an issue to Cline (AI coding agent) to fix it automatically
3. Cline writes the fix to disk
4. User can see the diff, accept or reject

This is for the project at: `C:\Users\USER\Downloads\New folder\Extention-master`

---

## Project Structure

```
C:\Users\USER\Downloads\New folder\Extention-master\
├── apps/
│   └── api/                          ← Express backend (Node/TypeScript, port 3000)
│       ├── src/
│       │   ├── integrations/
│       │   │   └── autofix/          ← THE MODULE WE BUILT (all 5 files)
│       │   │       ├── index.ts
│       │   │       ├── router.ts     ← 6 endpoints, THIS is where the bug is
│       │   │       ├── cline-engine.ts  ← loads the Cline bundle
│       │   │       ├── snapshot-store.ts
│       │   │       └── types.ts
│       │   └── routes/
│       │       └── index.ts          ← autofix router mounted at /api/v1/autofix
│       ├── test-e2e-autofix.mjs      ← end-to-end test script
│       └── .env                      ← has PLATFORM_API_KEY (OpenRouter deepseek)
└── cline-main/
    └── cline-main/                   ← Cline AI agent clone (the fix engine)
        ├── src/
        │   ├── hosts/
        │   │   ├── host-provider.ts           ← full gRPC version (NOT used)
        │   │   └── host-provider-standalone.ts ← our standalone stub (USED)
        │   ├── utils/path.ts         ← ALREADY FIXED: paths[0] not paths.shift()
        │   ├── autofix-entry.ts      ← bundle entry point
        │   └── vscode-shim.ts        ← vscode stub for headless mode
        ├── build-autofix-server.mjs  ← builds the bundle
        └── dist-autofix/
            └── autofix-entry.cjs     ← 42MB pre-compiled bundle (already built)
```

---

## What Works (Confirmed)

- ✅ `POST /api/v1/auth/login` — login works (email: jomodes777@gmail.com, password: password)
- ✅ `POST /api/v1/validate/sync` — finds code issues (returns 5-9 issues on test file)
- ✅ `POST /api/v1/autofix` — Cline boots, connects to OpenRouter AI, streams response
- ✅ Cline calls `write_to_file` tool with `success:true`
- ✅ `GET /api/v1/autofix/:taskId/status` — polling works
- ✅ `GET /api/v1/autofix/:taskId/diff` — diff endpoint works
- ✅ accept/reject endpoints exist and work structurally

---

## The One Remaining Bug

**Cline writes the fix then immediately reverts it.**

Server log proves this:
```
[cline] LOG File C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js has been reverted to its original content.
```

### Root Cause

In `cline-main/cline-main/src/core/task/tools/autoApprove.ts` line ~122:

```js
async shouldAutoApproveToolWithPath(blockname, autoApproveActionpath) {
    const cwd = await getCwd(getDesktopDir())
    const absolutePath = resolveWorkspacePath(cwd, autoApproveActionpath, ...)
    isLocalRead = isLocatedInPath(cwd, absolutePath)
    // ...
    if (isLocalRead && autoApproveLocal) return true  // ← needs this to be true
}
```

`getCwd()` is returning `""` (empty string). So `isLocatedInPath("", filePath)` returns `false`. Since the file is treated as "external" and `editFilesExternally: false`, auto-approval fails. Cline then enters the manual approval flow, nobody approves it (headless), so it reverts.

### Why getCwd() Returns ""

`getCwd()` calls `HostProvider.workspace.getWorkspacePaths()` which returns `overriddenWorkspacePaths ?? [process.cwd()]`.

We call `setWorkspace(resolvedRoot)` which calls `HostProvider.overrideWorkspacePaths([absolutePath])` on the bundle's HostProvider class.

BUT — in `host-provider-standalone.ts` line ~213 in the built bundle:
```js
_HostProvider.overriddenWorkspacePaths = null;  // ← RESET happening somewhere
```

This reset is clearing the override. In the Cline clone's task initialization, `clearTask()` or workspace manager setup is resetting the HostProvider paths back to null.

Specifically in `cline-main/cline-main/src/core/controller/index.ts`:
```js
this.workspaceManager = await setupWorkspaceManager({
    stateManager: this.stateManager,
    detectRoots: detectWorkspaceRoots,
})
const cwd = this.workspaceManager?.getPrimaryRoot()?.path || (await getCwd(getDesktopDir()))
```

`detectWorkspaceRoots` runs and either clears the override or the `workspaceManager` sets up with empty paths, and then `getCwd()` fallback is broken because `getDesktopDir()` also fails in headless mode.

---

## The Fix (From Working Version)

In `C:\Users\USER\Downloads\ClineMainCopyV2\cline-main\src\core\controller\codeReviewRoutes.ts` (the WORKING version), the fix that made it work was:

```javascript
// 1. Set workspace BEFORE initTask
HostProvider.overrideWorkspacePaths([localPath])

// 2. Spread existing autoApprovalSettings to preserve ALL fields
const autofixTaskSettings = {
    backgroundEditEnabled: true,
    autoApprovalSettings: {
        ...controller.stateManager.getGlobalSettingsKey("autoApprovalSettings"),
        actions: {
            ...controller.stateManager.getGlobalSettingsKey("autoApprovalSettings").actions,
            editFiles: true,
            editFilesExternally: false,
        },
    },
}
```

The spread matters — without it, `autoApprovalSettings.enabled` is undefined (falsy) and auto-approval silently fails.

However, in the new project, even with the spread applied, `getCwd()` still returns `""` because the workspace path gets reset during `initTask`.

---

## What Needs to Be Done

### Option A — Fix the workspace reset (correct fix)

Find where `overriddenWorkspacePaths` gets reset to null inside the bundle and prevent it.

**Step 1:** Search in the bundle for what resets it:
```bash
grep -n "overriddenWorkspacePaths = null\|overriddenWorkspacePaths = \[\]" \
  "cline-main/cline-main/dist-autofix/autofix-entry.cjs"
```

**Step 2:** Find which source file that corresponds to. It will be somewhere in `setupWorkspaceManager` or `clearTask()` or `reset()` in the controller.

**Step 3:** In `host-provider-standalone.ts`, add a guard: if `overriddenWorkspacePaths` is set, don't allow it to be cleared by anyone except `setWorkspace()`. Or: after `initTask` is called, immediately call `setWorkspace(resolvedRoot)` again to restore the override.

**Step 4:** Rebuild the bundle:
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\cline-main\cline-main"
node build-autofix-server.mjs
```

**Step 5:** Restart the server and run the test:
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\apps\api"
node test-e2e-autofix.mjs
```

### Option B — Bypass path check entirely (simpler fix)

In `autoApprove.ts` in the Cline clone, `getGlobalSettingsKey("yoloModeToggled")` returns `true` → bypasses ALL path checks → always returns `true` for auto-approval.

The issue: `yoloModeToggled` is a **state** key, not a settings key. In `StateManager.getGlobalSettingsKey()`, it only checks `remoteConfigCache`, `sessionOverrideCache`, `taskStateCache`, `globalStateCache`.

Fix: set it via the correct method:
```js
controller.stateManager.setGlobalState('yoloModeToggled', true)
```

BUT check whether `yoloModeToggled` is in the Settings type or the GlobalState type. In the working `ClineMainCopyV2`, look at `cline-main/src/shared/storage/state-keys.ts` or similar to confirm the correct setter.

If it's a settings key, use `stateManager.setGlobalState` — if it's a state key, it won't show up in `getGlobalSettingsKey`. This is likely why yolo mode approach didn't work earlier.

### Option C — Patch `getCwd()` fallback in the bundle source

In `cline-main/cline-main/src/utils/path.ts`:

```typescript
export async function getCwd(defaultCwd = ""): Promise<string> {
    const workspacePaths = await HostProvider.workspace.getWorkspacePaths({})
    return workspacePaths.paths[0] || defaultCwd
}
```

Change to use `process.cwd()` as ultimate fallback:
```typescript
export async function getCwd(defaultCwd = ""): Promise<string> {
    const workspacePaths = await HostProvider.workspace.getWorkspacePaths({})
    return workspacePaths.paths[0] || defaultCwd || process.cwd()
}
```

Then rebuild the bundle. This ensures that even if the override gets cleared, `getCwd()` returns a non-empty string. The file will then be treated as "external" — so ALSO set `editFilesExternally: true` in autofixSettings.

---

## How to Run the Test

**Start the server:**
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\apps\api"
npx ts-node src/server.ts
```

**Run the e2e test (in another terminal):**
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\apps\api"
node test-e2e-autofix.mjs
```

**What success looks like:**
```
✅  Logged in as jomodes765@gmail.com
🔧  Running autofix for: "getUserById uses loose equality..."
📤  Autofix start: 200 {"taskId":"...","workspaceId":"..."}
⏳  Polling...
📡    isActive=true isStreaming=true didEditFile=false
📡    isActive=true isStreaming=false didEditFile=true  ← KEY: this must be true
✅  Task finished. didEditFile=true
📄  Getting diff...
📊  hasChanges=true
--- diff shown here ---
✅  End-to-End Test Complete
```

**Confirm the file was changed:**
```bash
grep "u.id ==" "C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js"
# Should return nothing if fix was applied
grep "u.id ===" "C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js"
# Should return the fixed line
```

---

## Key Files Reference

| File | Purpose |
|------|---------|
| `apps/api/src/integrations/autofix/router.ts` | Main fix — autofix route handlers |
| `apps/api/src/integrations/autofix/cline-engine.ts` | Loads the Cline bundle, exposes controller |
| `cline-main/cline-main/src/hosts/host-provider-standalone.ts` | Standalone HostProvider stub |
| `cline-main/cline-main/src/utils/path.ts` | getCwd() — already fixed paths.shift() → paths[0] |
| `cline-main/cline-main/src/core/task/tools/autoApprove.ts` | Auto-approval logic (read-only, don't change) |
| `cline-main/cline-main/build-autofix-server.mjs` | Builds dist-autofix/autofix-entry.cjs |
| `apps/api/test-e2e-autofix.mjs` | End-to-end test script |

## Credentials / Env

- API server: `http://localhost:3000`
- Login: `jomodes777@gmail.com` / `password`
- AI key in `apps/api/.env`: `PLATFORM_API_KEY=sk-or-v1-...` (OpenRouter, model: deepseek/deepseek-v4-flash)
- Test repo: `C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js`

## After Autofix Works

Once the file edit persists (not reverted):
1. Remove `test-e2e-autofix.mjs` hardcoded issue — restore actual validation call
2. Test accept/reject flow
3. Connect the frontend (web UI) to call `/api/v1/autofix` on "Apply Fix" button click
