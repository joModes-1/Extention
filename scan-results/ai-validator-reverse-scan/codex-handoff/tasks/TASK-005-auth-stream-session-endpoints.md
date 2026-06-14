# TASK-005 — Add Auth to Stream Session Status + Delete Endpoints

**Severity**: P0  
**Category**: Security  
**Effort**: S (< 30 min)  
**Depends on**: Nothing  

---

## Context

`apps/api/src/routes/validate.ts` has two routes without `authenticate` middleware:
- `GET /api/v1/validate/stream/:sessionId/status` (line ~1047) — returns partial validation results
- `DELETE /api/v1/validate/stream/:sessionId` (line ~1150) — cancels another user's session

Any caller who guesses a `sessionId` can read code being validated or cancel an active session. Sessions use UUIDs so guessing is hard but not impossible, and the risk is an information disclosure + DoS.

## Exact File and Lines to Change

**File**: `apps/api/src/routes/validate.ts`

Find these two route handlers and add `authenticate` middleware + ownership check.

**GET status route** (around line 1047):
```typescript
// BEFORE
router.get('/stream/:sessionId/status', async (req, res, next) => {

// AFTER  
router.get('/stream/:sessionId/status', authenticate, async (req, res, next) => {
  // Add ownership check at the start of the handler:
  const session = validationStreamManager.getSession(req.params.sessionId);
  if (!session) {
    return res.status(404).json({ success: false, error: { code: 'SESSION_NOT_FOUND', message: 'Session not found' } });
  }
  if (session.userId && session.userId !== req.user!.id) {
    return res.status(403).json({ success: false, error: { code: 'ACCESS_DENIED', message: 'Access denied' } });
  }
  // ... rest of handler
```

**DELETE cancel route** (around line 1150):
```typescript
// BEFORE
router.delete('/stream/:sessionId', async (req, res, next) => {

// AFTER
router.delete('/stream/:sessionId', authenticate, async (req, res, next) => {
  const session = validationStreamManager.getSession(req.params.sessionId);
  if (session && session.userId && session.userId !== req.user!.id) {
    return res.status(403).json({ success: false, error: { code: 'ACCESS_DENIED', message: 'Access denied' } });
  }
  // ... rest of handler
```

Also confirm that `ValidationStreamManager` stores `userId` on sessions. If not, add it when `POST /validate/stream-session` or `POST /validate/stream-session-files` creates the session.

---

## Step-by-Step Implementation

1. Open `apps/api/src/routes/validate.ts`
2. Search for `'/stream/:sessionId/status'` — add `authenticate` to route handler
3. Add ownership check at start of handler body
4. Search for `router.delete('/stream/:sessionId'` — add `authenticate`
5. Add ownership check
6. Verify `ValidationStreamManager` stores `userId` on session creation
7. Run `pnpm --filter @ai-validator/api build`

---

## Verification Steps

1. `GET /validate/stream/any-id/status` with no auth header → 401
2. `GET /validate/stream/other-users-session/status` with valid auth → 403
3. `GET /validate/stream/own-session/status` with valid auth → 200
4. `DELETE /validate/stream/other-users-session` with valid auth → 403
5. `DELETE /validate/stream/own-session` with valid auth → 200

---

## Definition of Done

- [ ] Both routes require `authenticate`
- [ ] Both routes enforce ownership (user can only access own sessions)
- [ ] Build passes
- [ ] No regression on authenticated stream-session flow
