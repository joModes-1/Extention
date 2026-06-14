# TASK-018 — Replace Math.random() with crypto.randomInt() for OTP

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: Nothing (TASK-014 includes this)

---

## Context

`apps/api/src/routes/auth.ts:57, 182, 215` uses:
```typescript
Math.floor(100000 + Math.random() * 900000).toString()
```
`Math.random()` is not cryptographically secure (V8 uses XorShift128+, which is predictable given two observed outputs).

## File and Lines

**File**: `apps/api/src/routes/auth.ts`

Search for every occurrence of `Math.random()` used for OTP generation. There should be 3 occurrences (register, resend-verification, and one other).

**Replace every instance**:
```typescript
// BEFORE
Math.floor(100000 + Math.random() * 900000).toString()

// AFTER
const { randomInt } = await import('crypto');
randomInt(100000, 1000000).toString()
```

Or add at the top of the file:
```typescript
import { randomInt } from 'crypto';
```
And use `randomInt(100000, 1000000).toString()` at each call site.

Note: `randomInt(min, max)` returns a value in range `[min, max)` — so `randomInt(100000, 1000000)` gives 6-digit codes from 100000 to 999999 inclusive.

Note: If TASK-014 is being done at the same time, coordinate — both tasks modify the same OTP generation lines. Do TASK-014 and TASK-018 together in one PR.

## Verification

1. Register a new user 3 times in rapid succession → codes are not predictably sequential
2. Code is always exactly 6 digits
3. Build passes

## Definition of Done
- [ ] All 3 `Math.random()` OTP calls replaced with `crypto.randomInt()`
- [ ] Build passes
