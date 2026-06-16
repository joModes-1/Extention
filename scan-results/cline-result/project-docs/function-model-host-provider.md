# Function Model: `src/hosts/host-provider-standalone.ts`

**Class:** `HostProvider` (static singleton)  
**Role:** VS Code API stub for headless environments  
**Used by:** `cline-engine.ts` — initialized once at boot, then used via static methods throughout Cline internals

---

## Why This Exists

Cline was built as a VS Code extension. Its internals call VS Code APIs for workspace detection, file diffing, notifications, and terminal execution. In headless (server) mode there is no VS Code process. `HostProvider` stubs every VS Code API with safe no-ops or filesystem equivalents so Cline's core task loop runs without crashing.

---

## Function Reference

---

### `HostProvider.initialize()`

```typescript
static initialize(..._args: any[]): void
```

**What it does:**  
Creates the singleton `HostProvider` instance if one does not already exist. Idempotent — calling it multiple times is safe; only the first call creates the instance.

**Side effects:**  
- Sets `HostProvider._instance`
- Sets `extensionFsPath = process.cwd()`
- Sets `globalStorageFsPath = process.cwd() + '/.cline-data'`

**Called by:** `cline-engine.ts` once during the one-time boot sequence.

**What breaks if skipped:** Every static getter on `HostProvider` returns `undefined` methods → runtime errors when Cline's task loop calls `workspace.getWorkspacePaths()` or `diff.saveDocument()`.

---

### `HostProvider.overrideWorkspacePaths(paths: string[] | null)`

```typescript
static overrideWorkspacePaths(paths: string[] | null): void
```

**What it does:**  
Sets `HostProvider.overriddenWorkspacePaths` to the provided array. Pass `null` to clear the override and fall back to `process.cwd()`.

**Side effects:**  
Changes where Cline resolves relative file paths. After calling this, all file operations in the current task resolve paths against the new workspace root.

**Called by:** `cline-engine.ts` → `setWorkspace(resolvedRoot)` before every `initTask()` call.

**What breaks if skipped:** Cline resolves relative paths against `process.cwd()` (the API server's working directory) instead of the user's workspace. All `replace_in_file` paths resolve to the wrong location.

---

### `HostProvider.workspace.getWorkspacePaths()`

```typescript
async getWorkspacePaths(): Promise<{ paths: string[] }>
```

**What it does:**  
Returns `{ paths: HostProvider.overriddenWorkspacePaths ?? [process.cwd()] }`.

**Called by:** `WorkspaceRootManager` inside `initTask()` to detect the workspace roots.

**Return shape:**
```typescript
{ paths: ['/absolute/path/to/user/workspace'] }
```

---

### `HostProvider.diff.*` (all methods)

All diff-view methods are **no-ops** in headless mode:
- `showDiff()` → no-op (no VS Code diff editor to open)
- `openDiff()` → no-op
- `replaceText()` → no-op
- `truncateDocument()` → no-op
- `saveDocument()` → no-op
- `scrollDiff()` → no-op

**Important:** In headless mode, file saves happen via `fs.writeFileSync` inside `DiffViewProvider.saveChanges()` — NOT through these stubbed VS Code diff APIs. The stubs prevent crashes but the actual write path bypasses them entirely.

---

### `HostProvider.window.*` (all methods)

All window methods are **no-ops** or return empty values:
- `showMessage()` → no-op (no VS Code notification panel)
- `openFile()` → no-op
- `showTextDocument()` → no-op
- `showInputBox()` → resolves `undefined`
- `openSettings()` → no-op

---

### `HostProvider.env.*`

- `debugLog(msg)` → no-op
- `getHostVersion()` → returns `'0.0.0'`
- `clipboardReadText()` → returns `''`
- `clipboardWriteText()` → no-op
- `getTelemetrySettings()` → returns `{ crashReporter: false, telemetry: 'off' }`

---

## Key Properties

| Property | Value in headless mode | Used for |
|---|---|---|
| `extensionFsPath` | `process.cwd()` | Extension storage root |
| `globalStorageFsPath` | `process.cwd() + '/.cline-data'` | State + secrets persistence |
| `overriddenWorkspacePaths` | Set by `overrideWorkspacePaths()` | File path resolution |
