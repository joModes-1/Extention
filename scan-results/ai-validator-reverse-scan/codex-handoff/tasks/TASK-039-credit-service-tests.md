# TASK-039 — Write CreditService Unit Tests

**Severity**: P1 | **Category**: Testing | **Effort**: M | **Depends on**: TASK-031 (fix CI)

---

## Context

`apps/api/src/services/CreditService.ts` manages all financial logic (credit deduction, plan upgrades, quota tracking) — zero tests exist. The `deductActual()` method can drive balance negative (TASK-022). `setPlan()` destroys billing history. These are production financial operations with no automated safety net.

## File to Create

**File**: `apps/api/src/services/__tests__/CreditService.test.ts`

Use `mongodb-memory-server` for a real in-memory MongoDB (do not mock Mongoose — that hides real query bugs).

```typescript
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { CreditService } from '../CreditService';
import { Credit } from '../../models/Credit';

let mongod: MongoMemoryServer;
const service = new CreditService();

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  await Credit.deleteMany({});
});

describe('initializeUser', () => {
  test('creates credit record with plan defaults', async () => {
    await service.initializeUser('user1', 'free');
    const credit = await Credit.findOne({ userId: 'user1' });
    expect(credit).toBeTruthy();
    expect(credit!.planType).toBe('free');
    expect(credit!.creditBalance).toBeGreaterThan(0);
  });

  test('is idempotent (safe to call twice)', async () => {
    await service.initializeUser('user1', 'free');
    await service.initializeUser('user1', 'free'); // second call should not throw or duplicate
    const count = await Credit.countDocuments({ userId: 'user1' });
    expect(count).toBe(1);
  });
});

describe('reserveAndDeduct', () => {
  test('deducts tokens atomically', async () => {
    await service.initializeUser('user1', 'free');
    const result = await service.reserveAndDeduct('user1', 500, 300);
    expect(result.success).toBe(true);
    expect(result.deducted).toBe(800);
    const credit = await Credit.findOne({ userId: 'user1' });
    expect(credit!.totalUsed).toBe(800);
  });

  test('fails if insufficient balance', async () => {
    await Credit.create({ userId: 'user1', creditBalance: 100, planType: 'free', totalUsed: 0, validationsThisMonth: 0 });
    const result = await service.reserveAndDeduct('user1', 50, 100); // 150 > 100
    expect(result.success).toBe(false);
  });
});

describe('deductActual', () => {
  test('does not drive balance below zero', async () => {
    await Credit.create({ userId: 'user1', creditBalance: 50, planType: 'free', totalUsed: 0, validationsThisMonth: 0 });
    await service.deductActual('user1', 200); // more than balance
    const credit = await Credit.findOne({ userId: 'user1' });
    expect(credit!.creditBalance).toBeGreaterThanOrEqual(0); // must not be -150
  });
});

describe('checkAndConsumeQuota', () => {
  test('blocks when monthly quota exceeded', async () => {
    await Credit.create({ userId: 'user1', creditBalance: 9999999, planType: 'free', totalUsed: 0, validationsThisMonth: 100, monthAnchor: new Date() });
    const result = await service.checkAndConsumeQuota('user1', 'free');
    expect(result.allowed).toBe(false);
  });

  test('allows within quota', async () => {
    await service.initializeUser('user1', 'free');
    const result = await service.checkAndConsumeQuota('user1', 'free');
    expect(result.allowed).toBe(true);
  });
});

describe('setPlan', () => {
  test('upgrades credit balance to at least new plan allotment', async () => {
    await service.initializeUser('user1', 'free');
    await service.setPlan('user1', 'pro');
    const credit = await Credit.findOne({ userId: 'user1' });
    expect(credit!.planType).toBe('pro');
    // Pro plan should have more tokens than free
    expect(credit!.creditBalance).toBeGreaterThan(100000);
  });
});
```

Add `mongodb-memory-server` to devDependencies:
```bash
pnpm --filter @ai-validator/api add -D mongodb-memory-server
```

## Definition of Done
- [ ] Test file created with all scenarios above
- [ ] Tests run with `pnpm --filter @ai-validator/api test`
- [ ] All tests pass
- [ ] `deductActual` no-negative-balance test passes (will FAIL until TASK-022 is done)
