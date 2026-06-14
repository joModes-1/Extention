# TASK-022 — Add Floor Guard to CreditService.deductActual

**Severity**: P1  
**Category**: DataIntegrity / Financial  
**Effort**: S (< 30 min)  
**Depends on**: Nothing  

---

## Context

`apps/api/src/services/CreditService.ts` has a method `deductActual(userId, tokensUsed)` that deducts the actual token count after an AI call completes. The MongoDB update is:
```typescript
Credit.findOneAndUpdate({ userId }, { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } })
```
There is **no guard** checking `creditBalance >= tokensUsed`. This can drive `creditBalance` to negative values. A user who runs multiple concurrent validation requests can end up with a deeply negative balance with no recovery path shown in the code.

## Exact File and Lines to Change

**File**: `apps/api/src/services/CreditService.ts`

Find the `deductActual` method. Look for the `findOneAndUpdate` call inside it.

**Current (broken)**:
```typescript
async deductActual(userId: string, tokensUsed: number) {
  return Credit.findOneAndUpdate(
    { userId },
    { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } },
    { new: true }
  );
}
```

**Replace with**:
```typescript
async deductActual(userId: string, tokensUsed: number): Promise<{ success: boolean; newBalance: number }> {
  // Use $max to prevent going below 0
  const result = await Credit.findOneAndUpdate(
    { userId },
    [
      {
        $set: {
          creditBalance: { $max: [0, { $subtract: ['$creditBalance', tokensUsed] }] },
          totalUsed: { $add: ['$totalUsed', tokensUsed] }
        }
      }
    ],
    { new: true }
  );
  if (!result) {
    return { success: false, newBalance: 0 };
  }
  return { success: true, newBalance: result.creditBalance };
}
```

Note: The aggregation pipeline update syntax (`[{ $set: ... }]`) is supported by MongoDB 4.2+ and Mongoose 8+. Verify the MongoDB version (it's Atlas — should be fine).

Alternative simpler approach if aggregation pipeline not supported:
```typescript
// Two-step: deduct but not below 0
const actual = Math.max(0, tokensUsed);
const result = await Credit.findOneAndUpdate(
  { userId, creditBalance: { $gte: actual } },
  { $inc: { creditBalance: -actual, totalUsed: actual } },
  { new: true }
);
if (!result) {
  // Balance insufficient — deduct what's left
  const zeroOut = await Credit.findOneAndUpdate(
    { userId },
    [{ $set: { totalUsed: { $add: ['$totalUsed', '$creditBalance'] }, creditBalance: 0 } }],
    { new: true }
  );
  return { success: false, newBalance: 0 };
}
return { success: true, newBalance: result.creditBalance };
```

---

## Verification Steps

1. Set a user's `creditBalance` to 100 (tokens)
2. Call `deductActual(userId, 200)` (more than balance)
3. Check `creditBalance` — should be 0, not -100
4. Call `deductActual(userId, 50)` (normal deduction)
5. Check `creditBalance` — should be reduced by 50

---

## Definition of Done

- [ ] `deductActual` cannot drive `creditBalance` below 0
- [ ] `totalUsed` is still incremented correctly
- [ ] Build passes
- [ ] No regression on normal credit deduction
