# TASK-007 — Sandbox Autofix workspaceRoot (Path Traversal)

**Severity**: P0 | **Category**: Security | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/api/src/integrations/autofix/router.ts:64-66` accepts `workspaceRoot` from the HTTP request body and calls `path.resolve(workspaceRoot)` with no restriction on which directories are valid. Cline runs with `yoloModeToggled=true` (all edits auto-approved). An authenticated user can pass `workspaceRoot: "/"` or `workspaceRoot: "/etc"` or the API source directory and Cline will attempt to read and rewrite files there.

## Files to Change

**File**: `apps/api/src/integrations/autofix/router.ts`

Add an environment variable `AUTOFIX_WORKSPACE_BASE` that defines the only allowed base directory. Validate every request against it.

```typescript
import path from 'path';
import { AppError } from '../../middleware/errorHandler';

// Add near top of file, outside route handlers:
function getWorkspaceBase(): string {
  const base = process.env.AUTOFIX_WORKSPACE_BASE;
  if (!base) {
    throw new AppError('AUTOFIX_WORKSPACE_BASE is not configured', 500, 'MISCONFIGURED');
  }
  return path.resolve(base);
}

function validateWorkspaceRoot(workspaceRoot: string): string {
  const resolved = path.resolve(workspaceRoot);
  const base = getWorkspaceBase();
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    throw new AppError(
      'workspaceRoot is outside the allowed directory',
      400,
      'INVALID_WORKSPACE_PATH'
    );
  }
  // Block null bytes and shell metacharacters
  if (/[\x00;&|`$<>]/.test(workspaceRoot)) {
    throw new AppError('Invalid characters in workspaceRoot', 400, 'INVALID_WORKSPACE_PATH');
  }
  return resolved;
}
```

In the `POST /` route handler, replace the raw `path.resolve(workspaceRoot)` call:
```typescript
// BEFORE
const resolvedRoot = path.resolve(req.body.workspaceRoot);

// AFTER
const resolvedRoot = validateWorkspaceRoot(req.body.workspaceRoot);
```

Also add `AUTOFIX_WORKSPACE_BASE` to `.env.example`:
```
# Directory within which autofix is allowed to operate. Set to the user workspace mount point.
AUTOFIX_WORKSPACE_BASE=/var/workspaces
```

## Verification

1. `POST /api/v1/autofix` with `workspaceRoot: "/"` → 400 INVALID_WORKSPACE_PATH
2. `POST /api/v1/autofix` with `workspaceRoot: "/etc/passwd"` → 400
3. `POST /api/v1/autofix` with `workspaceRoot: "/var/workspaces/user123"` → proceeds normally
4. `AUTOFIX_WORKSPACE_BASE` not set → 500 MISCONFIGURED on request

## Definition of Done
- [ ] Path traversal outside base dir rejected with 400
- [ ] Null bytes and shell metacharacters rejected
- [ ] `AUTOFIX_WORKSPACE_BASE` documented in `.env.example`
- [ ] Existing valid requests still work
- [ ] Build passes
