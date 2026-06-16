# Function Model: `src/core/storage/StateManager.ts`

**Class:** `StateManager`  
**Pattern:** Singleton — one instance per Node.js process  
**Role:** In-memory state cache with debounced file persistence  
**Storage location:** `process.cwd()/.cline-data/` (API server CWD)

---

## Architecture

```
Caller writes → In-memory cache (instant)
                     ↓ (every write schedules a 500ms debounced flush)
              Disk (JSON files in globalStorageFsPath)
```

Reads ALWAYS come from in-memory cache. Disk is only for persistence across restarts. This means reads are synchronous and instant — no I/O on the hot path.

---

## Function Reference

---

### `StateManager.initialize(storage)`

```typescript
static async initialize(storage: StorageContext): Promise<StateManager>
```

**What it does:**
1. Creates a new `StateManager` instance
2. Loads all persisted state from disk into in-memory caches:
   - `globalStateCache` ← global settings JSON
   - `secretsCache` ← encrypted secrets JSON
   - `remoteConfigCache` ← remote config JSON
3. Returns the initialized instance

**Inputs:**
- `storage: StorageContext` — created by `createStorageContext({ workspacePath: process.cwd() })`

**Outputs:** `Promise<StateManager>`

**Side effects:** Reads from disk. Sets all cache maps. Does NOT write anything.

**Called by:** `cline-engine.ts` once during boot.

**What breaks if not called:** All `getGlobalSettingsKey()` reads return `undefined`. API config is never loaded.

---

### `StateManager.setApiConfiguration(apiConfiguration)`

```typescript
setApiConfiguration(apiConfiguration: ApiConfiguration): void
```

**What it does:**
1. Iterates every key in `apiConfiguration`
2. Classifies each key as either a **secret** (API keys, tokens) or a **setting** (provider ID, model ID)
3. Secrets → `setSecretsBatch()` → secretsCache + scheduled disk write
4. Settings → `setGlobalStateBatch()` → globalStateCache + scheduled disk write
5. Also calls `setRemoteConfigState()` for remote-config relevant fields

**Inputs:**
```typescript
{
  apiProvider: 'openrouter',
  openRouterApiKey: 'sk-or-v1-...',
  openRouterModelId: 'deepseek/deepseek-v4-flash'
}
```

**Side effects:**
- Updates in-memory caches immediately
- Schedules 500ms debounced disk write

**Called by:** `cline-engine.ts` once at boot with values from env vars `PLATFORM_PROVIDER`, `PLATFORM_API_KEY`, `PLATFORM_MODEL`.

**Important:** If you change `PLATFORM_MODEL` in `.env`, you must restart the server AND this method must be called again. The running Controller caches the model config from this one-time call.

---

### `StateManager.getGlobalSettingsKey(key)`

```typescript
getGlobalSettingsKey<K extends keyof Settings>(key: K): Settings[K]
```

**What it does:**  
Reads a settings value from in-memory caches with this exact precedence (highest wins):

1. **Remote config** — enterprise policies fetched from Cline's remote config endpoint (fire-and-forget during `initTask`). If `remoteConfigCache[key]` is defined, return it.
2. **Session override** — CLI flags like `--yolo` stored in `sessionOverrideCache`. If defined, return it.
3. **Task-specific settings** — the `taskSettings` passed to `initTask()`. Villa Code passes `{ autoApprovalSettings: { ... } }` here.
4. **Global settings** — the base settings from disk/`setApiConfiguration`.

**Returns:** The value for the requested key, or `undefined` if not set at any level.

**Called by:** Tool handlers to check `autoApprovalSettings`, model handlers to get API config, etc.

**Villa Code relevance:** Task settings passed via `initTask(..., { backgroundEditEnabled, autoApprovalSettings: { actions: { editFiles: true } } })` come from this precedence as level 3 — they override global but are overridden by remote/session.

---

### `StateManager.setGlobalState(key, value)`

```typescript
setGlobalState<K extends keyof GlobalStateAndSettings>(key: K, value: GlobalStateAndSettings[K]): void
```

**What it does:**
1. Writes `value` to `globalStateCache[key]` immediately
2. Marks `key` in `pendingGlobalState` set
3. Schedules debounced disk write (500ms)

**Inputs:** Any key from `GlobalStateAndSettings` type. Villa Code calls with `('yoloModeToggled', true)`.

**Side effects:**
- In-memory write: immediate
- Disk write: ≤500ms later

**Why Villa Code calls this:** `yoloModeToggled = true` makes `shouldAutoApproveToolWithPath()` return `true` unconditionally. Without it, the method checks `getCwd()` against the file path — but `getCwd()` returns the server's CWD (not the workspace), so path containment fails and all file edits are rejected.

---

### `StateManager.setSecretsBatch(secrets)`

```typescript
private setSecretsBatch(secrets: Partial<Secrets>): void
```

**What it does:** Writes multiple secret keys to `secretsCache` at once, schedules disk write.

**Called by:** `setApiConfiguration()` — you never call this directly.

**Disk format:** Secrets are stored in a separate JSON file from settings (not encrypted at rest — they are stored plaintext on the server filesystem).

---

### `StateManager.scheduleDebouncedPersistence()`

```typescript
private scheduleDebouncedPersistence(): void
```

**What it does:**
- Clears any existing pending timeout
- Sets a new 500ms timeout
- On timeout fires: writes all `pendingGlobalState` keys to disk as JSON

**Why 500ms:** Prevents hammering the disk on rapid successive writes. 500ms is the debounce window — all writes within a 500ms window are batched into one disk flush.

**Risk:** If the server process crashes within 500ms of a state write, that state is lost. Acceptable for configuration but means in-flight task state can be lost on crash.

---

## Cache Maps (Internal)

| Map | Type | What it holds |
|---|---|---|
| `globalStateCache` | `GlobalStateAndSettings` | All global settings — model config, auto-approval, etc. |
| `taskStateCache` | `Partial<Settings>` | Per-task overrides passed to `initTask()` |
| `secretsCache` | `Secrets` | API keys, tokens |
| `remoteConfigCache` | `Partial<RemoteConfigFields>` | Enterprise policy overrides |
| `pendingGlobalState` | `Set<string>` | Keys queued for next disk flush |

---

## Flaws

| Flaw | Severity | Detail |
|---|---|---|
| Secrets stored plaintext on disk | P1 | `.cline-data/` JSON files contain API keys in plaintext |
| No cross-process sync | P2 | If two API worker processes run, each has its own cache — state diverges |
| No encryption at rest | P1 | `secretsCache` persists to disk unencrypted |
