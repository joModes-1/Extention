# TASK-016 — Apply Rate Limiting to Validate Routes

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: TASK-015

---

## Context

`apps/api/src/routes/validate.ts:9` imports `createRateLimiter` and `createBurstLimiter` from `../middleware/rateLimiter` but never calls them — the limiters are never instantiated or applied. All validation endpoints (which call expensive AI APIs) are completely unthrottled. A user can make thousands of requests per second, exhausting AI credits and causing DoS.

## File to Change

**File**: `apps/api/src/routes/validate.ts`

Replace the dead imports with actual instantiation and application:

```typescript
// BEFORE (dead imports)
import { createRateLimiter, createBurstLimiter } from '../middleware/rateLimiter';

// AFTER (instantiate and use)
import { createRateLimiter, createBurstLimiter } from '../middleware/rateLimiter';

const rateLimiter = createRateLimiter();    // plan-based RPM limiter
const burstLimiter = createBurstLimiter();  // short-window burst limiter
```

Apply to all AI-consuming routes (the ones that already have the full middleware chain):

```typescript
router.post('/stream',              rateLimiter, burstLimiter, authenticate, abuseProtectionMiddleware, ...)
router.post('/sync',                rateLimiter, burstLimiter, authenticate, ...)
router.post('/async',               rateLimiter, burstLimiter, authenticate, ...)
router.post('/batch',               rateLimiter, burstLimiter, authenticate, ...)
router.post('/scoped-sync',         rateLimiter, burstLimiter, authenticate, ...)
router.post('/stream-session',      rateLimiter, burstLimiter, authenticate, ...)
router.post('/stream-session-files',rateLimiter, burstLimiter, authenticate, ...)
router.post('/code',                rateLimiter, burstLimiter, authenticate, ...)
router.post('/text',                rateLimiter, burstLimiter, authenticate, ...)
router.post('/design',              rateLimiter, burstLimiter, authenticate, ...)
```

Note: Place rate limiters BEFORE `authenticate` so IP-based limiting applies even before user identity is known (prevents DoS that targets the auth DB lookup).

## Verification

1. Send 61 requests in 1 minute (free plan limit is 10 RPM, pro is 60) → appropriate plan is throttled at its limit
2. Send 10 requests in 10 seconds (burst) → burst limiter kicks in
3. Rate limit headers visible in response (`X-RateLimit-*`)

## Definition of Done
- [ ] `createRateLimiter()` and `createBurstLimiter()` instantiated (not just imported)
- [ ] Applied to all AI-consuming validate routes
- [ ] Rate limiters return 429 with correct error shape
- [ ] Build passes
