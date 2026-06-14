# TASK-009 — Confirm and Add Auth to All Autofix Sub-Routes

**Severity**: P0 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/integrations/autofix/router.ts` mounts at `/api/v1/autofix`. The `POST /` (start) endpoint was confirmed to have `authenticate`. The remaining sub-routes — `GET /:taskId/status`, `GET /:taskId/diff`, `GET /:taskId/snapshot`, `POST /:taskId/accept`, `POST /:taskId/reject` — were not confirmed to have per-route auth AND the router does NOT apply `router.use(authenticate)` at the top level. Any unprotected route leaks AI-generated file diffs (source code).

## File to Change

**File**: `apps/api/src/integrations/autofix/router.ts`

**Step 1** — Add router-level auth (covers ALL routes in this router):
```typescript
import { authenticate } from '../../middleware/auth';

// Add immediately after `const router = Router();`
router.use(authenticate);
```

**Step 2** — Add ownership check helper (prevent user A reading user B's task):
```typescript
function requireTaskOwnership(req: AuthRequest, res: Response, next: NextFunction) {
  const task = autofixService.getTask(req.params.taskId);
  if (!task) {
    return res.status(404).json({ success: false, error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } });
  }
  if (task.userId !== req.user!.id) {
    return res.status(403).json({ success: false, error: { code: 'ACCESS_DENIED', message: 'Access denied' } });
  }
  next();
}
```

**Step 3** — Apply ownership check to all `:taskId` routes:
```typescript
router.get('/:taskId/status',   requireTaskOwnership, ...handler)
router.get('/:taskId/diff',     requireTaskOwnership, ...handler)
router.get('/:taskId/snapshot', requireTaskOwnership, ...handler)
router.post('/:taskId/accept',  requireTaskOwnership, ...handler)
router.post('/:taskId/reject',  requireTaskOwnership, ...handler)
```

## Verification

1. All autofix routes called with no auth → 401
2. `GET /:taskId/status` for another user's taskId → 403
3. `GET /:taskId/status` for own task → 200
4. `POST /` (start) still works with auth → 200

## Definition of Done
- [ ] `router.use(authenticate)` added at top of autofix router
- [ ] All `:taskId` routes have ownership check
- [ ] No autofix route is reachable without valid JWT
- [ ] Build passes
