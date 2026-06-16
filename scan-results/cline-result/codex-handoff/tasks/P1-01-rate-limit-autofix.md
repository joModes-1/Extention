# P1-01 — Add Rate Limiting to /autofix Route

**Severity:** P1  
**Category:** Security / Cost Protection  
**Source finding:** SEC-C-02

---

## Problem

`POST /api/v1/autofix` has `authenticate` middleware but no rate limit. Each call triggers an AI API call billed to Villa Code. An authenticated user can spam the endpoint.

---

## Change

In `apps/api/src/server.ts` or wherever the autofix router is mounted, apply the existing rate limit middleware:

```typescript
import { rateLimit } from '../middleware/rateLimit'

// Apply before the autofix router
app.use('/api/v1/autofix', rateLimit({ tier: 'pro', windowMs: 60_000, max: 10 }))
app.use('/api/v1/autofix', autofixRouter)
```

Adjust `max` based on your tier config. The goal is to limit to ≤10 autofix calls per minute per user.

---

## Verification

- 11th request in 60s returns HTTP 429
- 1st request succeeds normally
