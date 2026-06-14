# How to Fix the Autofix Pipeline — Complete AI Prompt

## Context

You are working on an autofix pipeline in this project:
`C:\Users\USER\Downloads\New folder\Extention-master`

The pipeline calls Cline (AI coding agent) to fix code issues and write them to disk.
Everything works EXCEPT the file write gets reverted after Cline finishes.

## The Exact Bug

Cline's `write_to_file` tool runs, reports `success:true`, but the file on disk is unchanged.
Server log always contains:
```
File C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js has been reverted to its original content.
```

And the path trace shows:
```
Utils.path.isLocatedInPath: resolving "" against "C:\Users\...\test-full-repo"
```

The first argument is `""` — empty string. This means `getCwd()` returns `""`.
Because `isLocatedInPath("", filePath)` returns `false`, the file is treated as "external".
With `editFilesExternally: false` (default), the edit is not auto-approved.
Cline enters the manual approval flow, nobody approves it (headless server), so it reverts.

## Root Cause — Confirmed

There is a WORKING version at `C:\Users\USER\Downloads\ClineMainCopyV2\cline-main`.
Comparing the two versions reveals the exact fix.

### Working version: `ClineMainCopyV2\cline-main\src\core\controller\index.ts`

`initTask()` has a **6th parameter `cwdOverride`**:

```typescript
async initTask(
    task?: string,
    images?: string[],
    files?: string[],
    historyItem?: HistoryItem,
    taskSettings?: Partial<Settings>,
    cwdOverride?: string,              // ← THIS PARAMETER IS THE FIX
) {
    // ...
    if (cwdOverride) {
        HostProvider.overrideWorkspacePaths([cwdOverride])  // sets paths INSIDE initTask
    }
    this.workspaceManager = await setupWorkspaceManager({
        stateManager: this.stateManager,
        detectRoots: cwdOverride
            ? async () => [{ path: cwdOverride, vcs: VcsType.None, isPrimary: true }]
            : detectWorkspaceRoots,
    })
    const cwd = cwdOverride || this.workspaceManager?.getPrimaryRoot()?.path || (await getCwd(getDesktopDir()))
```

And it's called with the repo path:
```typescript
const taskId = await controller.initTask(
    prompt,
    undefined,
    undefined,
    undefined,
    autofixTaskSettings,
    localPath,    // ← cwdOverride = the repo folder
)
```

### Broken version: `Extention-master\cline-main\cline-main\src\core\controller\index.ts`

`initTask()` only has 5 parameters — **missing `cwdOverride`**.

When `setupWorkspaceManager` runs without `cwdOverride`, it calls `detectWorkspaceRoots()` 
which returns the server's CWD (or empty), overwriting any `HostProvider.overrideWorkspacePaths()` 
call made before `initTask()`. That's why `getCwd()` returns `""`.

---

## The Fix — Step by Step

### Step 1: Add `cwdOverride` parameter to `initTask`

**File:** `C:\Users\USER\Downloads\New folder\Extention-master\cline-main\cline-main\src\core\controller\index.ts`

Find this function signature (around line 230):
```typescript
async initTask(
    task?: string,
    images?: string[],
    files?: string[],
    historyItem?: HistoryItem,
    taskSettings?: Partial<Settings>,
) {
```

Change it to:
```typescript
async initTask(
    task?: string,
    images?: string[],
    files?: string[],
    historyItem?: HistoryItem,
    taskSettings?: Partial<Settings>,
    cwdOverride?: string,
) {
```

### Step 2: Add the override logic inside `initTask`

In the same file, find where `setupWorkspaceManager` is called (should be just after `clearTask()`).
It looks like:
```typescript
this.workspaceManager = await setupWorkspaceManager({
    stateManager: this.stateManager,
    detectRoots: detectWorkspaceRoots,
})
const cwd = this.workspaceManager?.getPrimaryRoot()?.path || (await getCwd(getDesktopDir()))
```

Replace with:
```typescript
if (cwdOverride) {
    HostProvider.overrideWorkspacePaths([cwdOverride])
}
this.workspaceManager = await setupWorkspaceManager({
    stateManager: this.stateManager,
    detectRoots: cwdOverride
        ? async () => [{ path: cwdOverride, vcs: VcsType.None, isPrimary: true }]
        : detectWorkspaceRoots,
})
const cwd = cwdOverride || this.workspaceManager?.getPrimaryRoot()?.path || (await getCwd(getDesktopDir()))
```

You need to import `VcsType` if not already imported. Check the existing imports at the top of the file — it may already be there. If not:
```typescript
import { VcsType } from "@core/workspace/WorkspaceRootManager"  // adjust path as needed
```

### Step 3: Update `autofix-entry.ts` to export `VcsType` if needed

Check if `VcsType` is importable. Run:
```bash
grep -rn "VcsType" "C:\Users\USER\Downloads\New folder\Extention-master\cline-main\cline-main\src" | head -5
```

If it exists, note the import path and use it in Step 2.

### Step 4: Rebuild the bundle

```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\cline-main\cline-main"
node build-autofix-server.mjs
```

Wait ~2-3 minutes. Output should end with:
```
dist-autofix\autofix-entry.cjs  ~42mb
Build complete → dist-autofix/
```

### Step 5: Update the autofix router to pass `cwdOverride`

**File:** `C:\Users\USER\Downloads\New folder\Extention-master\apps\api\src\integrations\autofix\router.ts`

Find the `controller.initTask(...)` call:
```typescript
const taskId = await controller.initTask(prompt, undefined, undefined, undefined, autofixSettings)
```

Change it to:
```typescript
const taskId = await controller.initTask(prompt, undefined, undefined, undefined, autofixSettings, resolvedRoot)
```

`resolvedRoot` is already defined earlier in the same route handler as:
```typescript
const resolvedRoot = path.resolve(workspaceRoot)
```

Also make sure `autofixSettings` is correct. Use this exact pattern (spreads existing settings):
```typescript
const existingAutoApproval = controller.stateManager.getGlobalSettingsKey('autoApprovalSettings') || {}
const autofixSettings = {
    backgroundEditEnabled: true,
    autoApprovalSettings: {
        ...existingAutoApproval,
        actions: {
            ...(existingAutoApproval.actions || {}),
            editFiles: true,
            editFilesExternally: false,  // false is fine now because cwdOverride makes file "local"
        },
    },
}
```

### Step 6: Restart the server and run the test

Kill any running node processes, then:
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\apps\api"
npx ts-node src/server.ts
```

In another terminal:
```bash
cd "C:\Users\USER\Downloads\New folder\Extention-master\apps\api"
node test-e2e-autofix.mjs
```

### Step 7: Verify the file was edited

After the test completes:
```bash
grep "u.id ==" "C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js"
# Should return NOTHING (fix was applied)

grep "u.id ===" "C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js"
# Should return the fixed line
```

---

## What Success Looks Like

```
✅  Logged in as jomodes765@gmail.com
🔧  Running autofix for: "getUserById uses loose equality..."
📤  Autofix start: 200 {"taskId":"...","workspaceId":"..."}
⏳  Polling...
📡    isActive=true isStreaming=true didEditFile=false didFinish=false
📡    isActive=true isStreaming=false didEditFile=true  ← KEY LINE
✅  Task finished. didEditFile=true
📄  Getting diff...
📊  hasChanges=true
--- DIFF ---
--- testnew.js (before)
+++ testnew.js (after)
@@ -54,7 +54,7 @@
     getUserById(id) {
-        return this.users.find(u => u.id == id); // loose equality
+        return this.users.find(u => u.id === id);
     }
--- END DIFF ---
✅  Accept: 200
✅  End-to-End Test Complete
```

---

## Why This Works

When `cwdOverride` is passed to `initTask`:
1. `HostProvider.overrideWorkspacePaths([cwdOverride])` is called INSIDE `initTask` — AFTER `setupWorkspaceManager` runs, so it cannot be overwritten
2. `detectWorkspaceRoots` is replaced with a fixed function returning `[cwdOverride]` — workspace manager knows the repo path
3. `getCwd()` returns `cwdOverride` — non-empty string
4. `isLocatedInPath(cwdOverride, filePath)` returns `true` — file is "local"
5. `editFiles: true` + `isLocal: true` → auto-approval succeeds
6. `write_to_file` commits to disk and stays — no revert

---

## Credentials

- Server: `http://localhost:3000`
- Login: `jomodes777@gmail.com` / `password`  
- AI key in `apps/api/.env`: `PLATFORM_API_KEY=sk-or-v1-...` (OpenRouter deepseek)
- Test repo: `C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js`
