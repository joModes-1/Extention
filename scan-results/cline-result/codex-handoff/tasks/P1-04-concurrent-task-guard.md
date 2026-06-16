# P1-04 — Guard Against Concurrent Autofix Task Requests

**Severity:** P1  
**Category:** Architecture / Data Integrity  
**Source finding:** FLAW-INT-01, SEC-C-04

---

## Problem

The Cline Controller is a global singleton. Only one task can run at a time. If two users (or the same user twice) hit `/autofix` simultaneously:
- The second `initTask()` may receive the first task's ID
- Or workspace paths may be overridden mid-task
- Or one user's file edit may happen in the wrong workspace

---

## Fix Options (Choose One)

### Option A: 429 on busy (simplest)

In `router.ts POST /autofix`:

```typescript
const controller = await getClineController()
if (controller.task !== null) {
  res.status(429).json({ success: false, error: 'Autofix engine busy. Try again shortly.' })
  return
}
```

This is safe but limits throughput to 1 concurrent autofix globally.

### Option B: Per-user queue (better UX)

Create a `AutofixQueue` service that holds one pending request per userId, rejects if already queued:

```typescript
const queue = new Map<string, Promise<any>>()  // userId → in-flight promise

if (queue.has(userId)) {
  res.status(429).json({ success: false, error: 'You already have an autofix in progress.' })
  return
}

const p = processAutofix(req, res)
queue.set(userId, p)
p.finally(() => queue.delete(userId))
```

This allows multiple users to use autofix serially (queued per user) without blocking each other — but note the singleton controller still serializes execution.

---

## Verification

- Two simultaneous POST /autofix from different users: second gets 429 (Option A) or queues and runs after first (Option B)
- No workspace path cross-contamination in logs
