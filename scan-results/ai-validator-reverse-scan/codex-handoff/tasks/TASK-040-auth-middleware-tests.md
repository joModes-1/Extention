# TASK-040 — Write Auth Middleware Tests

**Severity**: P1 | **Category**: Testing | **Effort**: M | **Depends on**: TASK-031 (fix CI)

---

## Context

`apps/api/src/middleware/auth.ts` handles JWT verification, API key authentication, admin access, and plan gating — zero tests exist. A regression here breaks all authenticated functionality. The WebSocket API key bug (TASK-004 — accepts any string) would have been caught by a test.

## File to Create

**File**: `apps/api/src/middleware/__tests__/auth.test.ts`

```typescript
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { User } from '../../models/User';
import { authenticate, requireAdmin } from '../auth';

const JWT_SECRET = 'test-secret-min-32-chars-for-testing';
process.env.JWT_SECRET = JWT_SECRET;
process.env.API_KEY_HASH_SECRET = 'test-api-key-hash-secret-32-chars-ok';

// Minimal Express app for testing
const app = express();
app.use(express.json());
app.get('/protected', authenticate, (req, res) => res.json({ userId: (req as any).user.id }));
app.get('/admin-only', authenticate, requireAdmin, (req, res) => res.json({ ok: true }));

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
afterAll(async () => { await mongoose.disconnect(); await mongod.stop(); });
afterEach(async () => { await User.deleteMany({}); });

function makeToken(userId: string, role = 'user', plan = 'free'): string {
  return jwt.sign({ sub: userId, email: 'test@test.com', plan, role }, JWT_SECRET, { expiresIn: '30m' });
}

describe('authenticate middleware', () => {
  test('401 when no token provided', async () => {
    await request(app).get('/protected').expect(401);
  });

  test('401 when token is expired', async () => {
    const user = await User.create({ email: 'u@test.com', password: 'hashedpw', status: 'active' });
    const token = jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: '-1s' });
    await request(app).get('/protected').set('Authorization', `Bearer ${token}`).expect(401);
  });

  test('401 when token is malformed', async () => {
    await request(app).get('/protected').set('Authorization', 'Bearer notavalidjwt').expect(401);
  });

  test('403 when account is disabled', async () => {
    const user = await User.create({ email: 'u@test.com', password: 'hashedpw', status: 'disabled' });
    const token = makeToken(user.id);
    await request(app).get('/protected').set('Authorization', `Bearer ${token}`).expect(403);
  });

  test('200 with valid token for active user', async () => {
    const user = await User.create({ email: 'u@test.com', password: 'hashedpw', status: 'active' });
    const token = makeToken(user.id);
    const res = await request(app).get('/protected').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.userId).toBe(user.id);
  });
});

describe('requireAdmin middleware', () => {
  test('403 when user is not admin', async () => {
    const user = await User.create({ email: 'u@test.com', password: 'hashedpw', status: 'active', role: 'user' });
    const token = makeToken(user.id, 'user');
    await request(app).get('/admin-only').set('Authorization', `Bearer ${token}`).expect(403);
  });

  test('200 when user is admin', async () => {
    const user = await User.create({ email: 'a@test.com', password: 'hashedpw', status: 'active', role: 'admin' });
    const token = makeToken(user.id, 'admin');
    await request(app).get('/admin-only').set('Authorization', `Bearer ${token}`).expect(200);
  });
});
```

Install `supertest` if not present:
```bash
pnpm --filter @ai-validator/api add -D supertest @types/supertest
```

## Definition of Done
- [ ] All test cases above pass
- [ ] Tests confirm disabled accounts cannot authenticate
- [ ] Tests confirm admin-only routes reject non-admins
- [ ] Tests run with `pnpm --filter @ai-validator/api test`
- [ ] CI runs these tests (after TASK-031)
