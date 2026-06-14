# TASK-021 — Fix PendingPayment.amount: Float → Integer Cents

**Severity**: P1 | **Category**: DataIntegrity | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/api/src/models/PendingPayment.ts:19` — `amount: { type: Number }` stores monetary values as IEEE 754 float64. `29.99 * 3 = 89.97000000000001` in floating point. Audit records are corrupted by rounding errors.

## Files to Change

### File 1: `apps/api/src/models/PendingPayment.ts`

```typescript
// BEFORE
amount: { type: Number, required: true },
currency: { type: String, default: 'USD' },

// AFTER
amountCents: { type: Number, required: true },  // integer, in smallest currency unit (cents/fils)
currency: { type: String, default: 'USD' },
```

### File 2: `apps/api/src/routes/plan.ts` — upgrade handler

Where `PendingPayment.create()` is called, convert the amount to cents:

```typescript
// BEFORE
await PendingPayment.create({ userId, targetPlan, orderTrackingId, amount: planPrice, currency: 'USD' });

// AFTER
const amountCents = Math.round(planPrice * 100); // convert dollars to cents
await PendingPayment.create({ userId, targetPlan, orderTrackingId, amountCents, currency: 'USD' });
```

### File 3: Any place that reads `pending.amount`

Search for `pending.amount` and `payment.amount` in the codebase. Each read needs `.amountCents / 100` to convert back to display dollars.

### Migration script

**File**: `apps/api/src/scripts/migrate-payment-amounts.ts`

```typescript
// For existing records that have `amount` as float, convert to `amountCents`
const payments = await PendingPayment.find({ amountCents: { $exists: false } });
for (const p of payments) {
  p.amountCents = Math.round((p as any).amount * 100);
  await p.save();
}
```

## Verification

1. Create a plan upgrade for $29.99 → `amountCents: 2999` stored in DB (not 29.99)
2. Display layer shows `$29.99` (2999 / 100)
3. Run `db.pendingpayments.find({ amountCents: { $exists: false } })` → empty after migration

## Definition of Done
- [ ] `amount` field renamed to `amountCents` (integer)
- [ ] All writes store integer cents
- [ ] All reads convert back to display value where needed
- [ ] Migration script converts existing float records
- [ ] Build passes
