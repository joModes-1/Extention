# TASK-006 — Add Auth to /validate/discover Endpoint

**Severity**: P0  
**Category**: Security  
**Effort**: S (< 30 min)  
**Depends on**: Nothing  

---

## Context

`POST /api/v1/validate/discover` at `apps/api/src/routes/validate.ts:297` has no `authenticate` middleware. It accepts an arbitrary `workspaceRoot` path from the request body and scans the server filesystem, returning file paths, line counts, sizes, and language breakdown. Any unauthenticated caller can enumerate the server's filesystem.

## Exact File and Lines to Change

**File**: `apps/api/src/routes/validate.ts`

Find the discover route (around line 297):
```typescript
// BEFORE
router.post('/discover', validateRequest(discoverySchema), async (req, res, next) => {

// AFTER
router.post('/discover', authenticate, validateRequest(discoverySchema), async (req, res, next) => {
```

Also add path containment validation inside the handler:
```typescript
const { workspaceRoot } = req.body;
const resolvedRoot = path.resolve(workspaceRoot);

// Ensure workspaceRoot is within an allowed base directory
// For server-side discovery, require it to be within the app's workspace base
const ALLOWED_BASE = process.env.WORKSPACE_BASE_DIR || path.join(process.cwd(), 'workspaces');
if (!resolvedRoot.startsWith(ALLOWED_BASE)) {
  return next(new AppError('workspaceRoot is outside allowed directory', 400, 'INVALID_PATH'));
}
```

Note: If the `/discover` endpoint is designed to scan the user's local filesystem (not the server filesystem), it should be redesigned to accept file contents directly rather than paths. Flag this design question to the team.

---

## Step-by-Step Implementation

1. Open `apps/api/src/routes/validate.ts`
2. Search for the route handler matching `'/discover'`
3. Add `authenticate` as the first middleware argument
4. Add path containment check at the start of the handler
5. Add `import path from 'path'` if not already imported (check top of file)
6. Run `pnpm --filter @ai-validator/api build`

---

## Verification Steps

1. `POST /validate/discover` with no auth header → 401
2. `POST /validate/discover` with valid auth + valid workspace root → 200
3. `POST /validate/discover` with valid auth + `workspaceRoot: "/"` → 400 INVALID_PATH
4. `POST /validate/discover` with valid auth + `workspaceRoot: "/etc"` → 400 INVALID_PATH

---

## Definition of Done

- [ ] Route requires `authenticate`
- [ ] `workspaceRoot` path is validated against an allowed base directory
- [ ] Build passes
- [ ] 401 on unauthenticated call
- [ ] 400 on path traversal attempt
