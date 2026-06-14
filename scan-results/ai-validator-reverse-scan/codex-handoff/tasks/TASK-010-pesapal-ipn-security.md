# TASK-010 — Add Security Guard to PesaPal IPN Endpoint

**Severity**: P0  
**Category**: Security / Payment  
**Effort**: M (2-4 hours)  
**Depends on**: Nothing  

---

## Context

`GET /api/v1/plan/ipn` at `apps/api/src/routes/plan.ts:170` is entirely unauthenticated. PesaPal GET-type IPN has no built-in HMAC signature. An attacker who has initiated a real payment (obtaining a valid `orderTrackingId`) could potentially race the IPN before payment completes.

The current security model relies solely on:
1. The IPN URL being "secret" (security through obscurity — insufficient)
2. Re-querying PesaPal for the actual transaction status (this is correct behavior)
3. The `paidAt` guard preventing double-upgrade (correct but not atomic)

## Exact Files and Lines to Change

**File**: `apps/api/src/routes/plan.ts` (IPN handler around line 170)

### Fix 1: Add per-orderTrackingId rate limiting

Install `express-rate-limit` (already in package.json). Create a tight limiter for IPN:

```typescript
import rateLimit from 'express-rate-limit';

const ipnRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 5,                    // max 5 requests per orderTrackingId per 10 min
  keyGenerator: (req) => `ipn_${req.query.orderTrackingId || req.ip}`,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many IPN requests' } }
});

// Apply to route:
router.get('/ipn', ipnRateLimit, async (req, res, next) => {
```

### Fix 2: Make the paidAt guard atomic

**Current (TOCTOU)**:
```typescript
const pending = await PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } });
// ... other operations ...
pending.paidAt = new Date();
await pending.save();
```

**Replace with atomic findOneAndUpdate**:
```typescript
const pending = await PendingPayment.findOneAndUpdate(
  { orderTrackingId, paidAt: { $exists: false } },
  { $set: { paidAt: new Date() } },
  { new: true }
);
if (!pending) {
  // Either doesn't exist or already processed
  return res.status(200).json({ success: true }); // acknowledge to PesaPal
}
// Now apply the upgrade (pending is guaranteed to be uniquely claimed by this request)
await User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
await CreditService.setPlan(pending.userId, pending.targetPlan);
```

### Fix 3: Validate orderTrackingId format

```typescript
const orderTrackingId = String(req.query.orderTrackingId || '');
// PesaPal orderTrackingId is a UUID format
if (!/^[0-9a-f-]{36}$/i.test(orderTrackingId)) {
  return res.status(400).json({ success: false, error: { code: 'INVALID_IPN', message: 'Invalid tracking ID' } });
}
```

---

## Step-by-Step Implementation

1. Open `apps/api/src/routes/plan.ts`
2. Add `ipnRateLimit` middleware to the IPN route
3. Add `orderTrackingId` format validation
4. Replace the `findOne` + `save` pattern with atomic `findOneAndUpdate`
5. Move plan upgrade steps to AFTER the atomic claim succeeds
6. Run `pnpm --filter @ai-validator/api build`

---

## Verification Steps

1. Fire IPN with invalid `orderTrackingId` format → 400
2. Fire IPN 6 times in 10 minutes for same order → 6th request gets 429
3. Fire two simultaneous IPN requests for same order → only one should result in upgrade
4. Fire IPN for a completed order (paidAt already set) → 200 (acknowledged) but no duplicate upgrade

---

## Definition of Done

- [ ] Rate limiter applied to IPN endpoint
- [ ] `orderTrackingId` format validated
- [ ] Atomic `findOneAndUpdate` prevents TOCTOU double-upgrade
- [ ] Build passes
- [ ] PesaPal can still deliver successful IPN (don't break the happy path)
