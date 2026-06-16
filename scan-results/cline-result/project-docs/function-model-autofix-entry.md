# Function Model: `src/autofix-entry.ts`

**File type:** Bundle entry point  
**Consumed by:** `apps/api/src/integrations/autofix/cline-engine.ts` via `require()`  
**Build output:** `dist-autofix/autofix-entry.cjs`

---

## Purpose

This is the single file compiled by `build-autofix-server.mjs` into the CJS bundle. It re-exports the six classes Villa Code needs for headless autofix. It does NOT define any logic of its own — it is a pure re-export barrel.

---

## Critical Import Order

```typescript
import '@/utils/path'   // MUST be first
```

This registers `String.prototype.toPosix` on the global `String` prototype. Every path operation inside Cline calls `.toPosix()` on relative paths. If this import is absent or reordered below the other exports, every `replace_in_file` call throws:

```
TypeError: relPath.toPosix is not a function
```

and Cline reverts the file, making it appear as if no edit happened.

---

## Exports

| Export | Source | Used by cline-engine.ts |
|---|---|---|
| `HostProvider` | `@/hosts/host-provider-standalone` | Boot + workspace override |
| `StateManager` | `@/core/storage/StateManager` | API config + global state |
| `Controller` | `@/core/controller` | Task lifecycle |
| `Logger` | `@/shared/services/Logger` | Log piping |
| `createStorageContext` | `@/shared/storage/storage-context` | Storage init |
| `ClineEndpoint` | `@/config` | Endpoint configuration |

---

## What Would Break If This File Changed

| Change | Effect |
|---|---|
| Remove `import '@/utils/path'` | All `replace_in_file` calls silently fail — file reverted |
| Add a new export without rebuilding the bundle | New export not available at runtime |
| Reorder imports so `@/utils/path` is not first | Same as removing it — race with prototype registration |
