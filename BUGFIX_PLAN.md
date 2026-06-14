# Villa Code — Master Bug-Fix Plan

> Generated: 2026-06-13  
> Source: `scan-results/ai-validator-reverse-scan/MASTER-BUG-REGISTER.md` + Phase 10 gap report  
> Total findings: 154 bugs across 9 categories (35 P0 / 62 P1 / 57 P2)

---

## How to Read This Plan

Each fix is tagged with the bug ID from the master register, the file(s) to change, and a **"breaks if done wrong"** note listing what other features depend on that code. Work through phases in order — later phases assume earlier ones are done.

Effort labels: **S** = under 1h · **M** = half day · **L** = full day or more

---

## Function Dependency Map (read before touching any file)

```
config/index.ts
  └── imported by: server.ts, ALL routes, ALL middleware, websocket/index.ts,
                   orchestrator/index.ts, services/*, worker.ts
      ❗ Changing this file affects every other file in the codebase.
         Always add env-var guards, never remove defaults without a migration plan.

middleware/auth.ts  (authenticate, requireAdmin, requirePlan, optionalAuth)
  └── used by: every protected route in routes/*, integrations/autofix/router.ts,
               integrations/github-pr-review/webhook-router.ts
      websocket/index.ts has its OWN separate auth — it does NOT call authenticate()
      ❗ Fixing WebSocket auth (TASK-004) requires editing websocket/index.ts separately.

services/CreditService.ts  (reserveAndDeduct, deductActual, checkAndConsumeQuota, setPlan)
  └── called by: middleware/creditCheck.ts → used by validate routes (sync/async/batch/stream)
                 apps/worker/src/worker.ts → deductActual after job completes
                 routes/auth.ts → setPlan after plan upgrade
      ❗ Double-billing bug (DI-P0-01): creditCheck.ts deducts on enqueue AND worker deducts
         on complete. Fix requires coordinating both files simultaneously.

orchestrator/index.ts  (orchestrateValidation / EnhancedOrchestrator)
  └── called by: routes/validate.ts (sync, stream, scoped-sync, batch via worker)
                 apps/worker/src/worker.ts
      ❗ buildVillaAiInput hardcodes privacyMode — fixing L-01/S-27 only requires
         changing the one function; orchestrateValidation callers pass privacyMode
         already in their input objects.

integrations/autofix/cline-engine.ts  (singleton _controller)
  └── called by: integrations/autofix/router.ts (all autofix routes)
      ❗ Replacing singleton with Map<taskId, Controller> requires updating all
         references in router.ts that access _controller directly.

routes/plan.ts  (IPN handler, verify handler, checkout)
  └── depends on: services/PesaPalService.ts, models/PendingPayment.ts,
                  services/CreditService.ts
      ❗ IPN and verify both touch PendingPayment + CreditService.
         Fix both atomically (TASK-010 + SEC-P1-08/09) to avoid a window where
         one path is fixed and the other still has the TOCTOU.

models/User.ts  (apiKeys, apiKeyHashes, emailVerificationCode)
  └── read by: middleware/auth.ts (apiKeys + apiKeyHashes)
               routes/auth.ts (register, verify-email, login, refresh)
               websocket/index.ts
      ❗ Migrating from plaintext apiKeys → hashed apiKeyHashes (TASK-012) is the
         most dangerous migration. auth.ts already queries BOTH arrays ($or). Do the
         migration in 3 steps: (1) add apiKeyHashes field, (2) backfill hashes,
         (3) remove legacy apiKeys field + old branch in auth.ts.
```

---

## PHASE 1 — P0 Security: Fix Before Any User Traffic

> These are independently fixable. Fixing one does not break another unless noted.

---

### 1.1 CORS Empty Array (S-06 / CF-03)
**File:** `apps/api/src/config/index.ts:31–34`, `apps/api/src/server.ts:37–40`  
**Bug:** `parseCorsOrigins()` returns `[]` when env var is unset. Passing `{ origin: [] }` to `cors()` reflects any Origin with credentials → worst possible CORS config.  
**Current state:** The code already has a `parseCorsOrigins()` function. It currently logs a warning and returns `[]`. That `[]` is the live exploit.  
**Fix:**
```typescript
// config/index.ts — parseCorsOrigins()
if (env === 'production') {
  if (!process.env.CORS_ORIGINS) {
    throw new Error('[STARTUP] CORS_ORIGINS must be set in production');
  }
}
// Return false (deny all) instead of [] when empty
return process.env.CORS_ORIGINS ? ... : false;
```
And in `server.ts`, change the cors call to handle `false`:
```typescript
cors({ origin: config.api.corsOrigins || false, credentials: true })
```
**Breaks if done wrong:** Nothing breaks — this is pure config. In dev, `false` would block the dashboard. Keep `['http://localhost:3000', 'http://localhost:3002']` as the dev default.  
**Effort:** S

---

### 1.2 JWT Secret Fallback (S-05 / CF-01)
**File:** `apps/api/src/config/index.ts:47–53`  
**Bug:** Non-production environments fall back to known committed string `'development-only-default-secret-min-32-chars-long'`. Anyone can forge tokens in staging/CI.  
**Current state:** Code already throws in production. The non-production fallback is the problem.  
**Fix:** Remove the fallback entirely. Require the env var in all environments:
```typescript
jwtSecret: (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters');
  }
  return secret;
})(),
```
Add `JWT_SECRET=any-32-char-local-dev-secret-here` to `.env.example` and local dev docs.  
**Breaks if done wrong:** Every local dev environment will throw at startup until `.env` is set. Pre-warn contributors.  
**Effort:** S

---

### 1.3 API Key Hash Secret Fallback (S-14 / CF-02)
**File:** `apps/api/src/utils/crypto.ts:3`  
**Bug:** `API_KEY_HASH_SECRET` falls back through `JWT_SECRET` to `'default-secret-change-in-production'`.  
**Fix:**
```typescript
const API_KEY_HASH_SECRET = (() => {
  const s = process.env.API_KEY_HASH_SECRET;
  if (!s || s.length < 32) throw new Error('API_KEY_HASH_SECRET must be set');
  return s;
})();
```
Never share this secret with JWT_SECRET.  
**Depends on:** 1.2 (both must be set together in `.env`)  
**Effort:** S

---

### 1.4 WebSocket API Key Accepts Any String (S-04)
**File:** `apps/api/src/websocket/index.ts:32–36`  
**Bug:** When a client connects via WebSocket with an `apiKey`, no DB lookup is done. Any string is accepted and gets a synthetic `userId`.  
**Fix:** Add DB lookup using the same hash-and-find logic as `middleware/auth.ts`:
```typescript
import { hashApiKey } from '../utils/crypto';
import { User } from '../models/User';

// In the apiKey auth branch of websocket handshake:
const hashedKey = hashApiKey(apiKey);
const user = await User.findOne({
  $or: [
    { apiKeys: apiKey },  // legacy, until migration complete
    { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
  ]
});
if (!user) { socket.disconnect(true); return; }
```
**Breaks if done wrong:** All WebSocket clients using API key auth will be disconnected until they provide a valid key. Test the VS Code extension's WebSocket flow after this fix.  
**Effort:** S

---

### 1.5 Add Auth to Three Unauthenticated Endpoints (S-11, S-12, A-01, A-02, A-03)
**Files:** `apps/api/src/routes/validate.ts:297, 1047, 1150`  
**Bugs:**
- `POST /validate/discover` (line 297) — no auth, server filesystem scan
- `GET /validate/stream/:sessionId/status` (line 1047) — no auth, anyone reads output
- `DELETE /validate/stream/:sessionId` (line 1150) — no auth, anyone cancels sessions

**Fix:** Add `authenticate` middleware to all three routes, plus an ownership check on the stream routes:
```typescript
// /validate/discover
router.post('/discover', authenticate, async (req, res) => { ... });

// stream status — add ownership check
router.get('/stream/:sessionId/status', authenticate, async (req, res) => {
  const session = streamManager.getSession(sessionId);
  if (session.userId !== req.user!.id) return res.status(403).json({ error: 'FORBIDDEN' });
  ...
});

// stream delete
router.delete('/stream/:sessionId', authenticate, async (req, res) => {
  const session = streamManager.getSession(sessionId);
  if (session.userId !== req.user!.id) return res.status(403).json({ error: 'FORBIDDEN' });
  ...
});
```
Also apply `isSubPath` containment check to `workspaceRoot` in `/discover`:
```typescript
import path from 'path';
const resolvedRoot = path.resolve(workspaceRoot);
const allowedBase = process.env.ALLOWED_WORKSPACE_BASE || '/workspace';
if (!resolvedRoot.startsWith(allowedBase)) {
  return res.status(400).json({ error: 'INVALID_WORKSPACE_PATH' });
}
```
**Breaks if done wrong:** The VS Code extension calls `/discover` — ensure extension sends auth header. Check `ValidationClient.ts` in `extensions/vscode/src/client/`.  
**Effort:** S

---

### 1.6 Autofix Singleton → Per-Task Controller Map (S-17 / R-03)
**File:** `apps/api/src/integrations/autofix/cline-engine.ts:28–31`  
**Bug:** Module-level `_controller` singleton. Second user's `initTask()` overwrites first user's task state.  
**Fix:** Replace singleton with a Map keyed by taskId:
```typescript
// Remove: let _controller: ClineController | undefined;
const controllers = new Map<string, ClineController>();

export async function initTask(taskId: string, options: TaskOptions) {
  const controller = new ClineController(options);
  controllers.set(taskId, controller);
  return controller;
}

export function getController(taskId: string) {
  return controllers.get(taskId);
}

export function cleanupTask(taskId: string) {
  controllers.delete(taskId);
}
```
Then update `integrations/autofix/router.ts` to pass `taskId` through all sub-route handlers.  
**Breaks if done wrong:** All autofix sub-routes (`/:taskId/status`, `/diff`, `/accept`, `/reject`) must use `getController(taskId)` instead of the old singleton. Go through router.ts and replace every `_controller` reference.  
**Effort:** M

---

### 1.7 Sandbox Autofix workspaceRoot (S-09)
**File:** `apps/api/src/integrations/autofix/router.ts:64–66`  
**Bug:** `workspaceRoot` from request body is `path.resolve()`d with no containment check. Cline gets write access to any path including `/etc`.  
**Fix:**
```typescript
const resolvedRoot = path.resolve(workspaceRoot);
const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE;
if (!allowedBase) throw new Error('AUTOFIX_WORKSPACE_BASE must be configured');
if (!resolvedRoot.startsWith(path.resolve(allowedBase))) {
  return res.status(400).json({ error: 'WORKSPACE_PATH_NOT_ALLOWED' });
}
```
**Depends on:** 1.6 (autofix routes refactor)  
**Effort:** S

---

### 1.8 Fix IDE OAuth Callback: Tokens in URL (S-10)
**File:** `apps/dashboard/src/app/login/success/page.tsx:22–27`  
**Bug:** `accessToken` and `refreshToken` passed as URL query params. Exposed in browser history, logs, CDN, referrer headers.  
**Fix (short-term):** Use `window.history.replaceState({}, '', '/login/success')` immediately after reading the tokens from the URL to clear them from history. Then store in memory only (not localStorage).  
**Fix (proper):** Issue a short-lived opaque exchange code server-side. The success page exchanges the code for tokens via a POST to a Next.js API route that sets httpOnly cookies, then redirects without tokens in URL.  
**Effort:** M (proper fix) / S (short-term mitigation)

---

### 1.9 PesaPal IPN: Add Auth + Make paidAt Atomic (S-01 / R-01 / SEC-P1-08)
**File:** `apps/api/src/routes/plan.ts:170, 185–191`  
**Bugs:** (a) No auth/signature on IPN. (b) TOCTOU race: `findOne + save` not atomic.  
**Fix (a):** Add IP allowlist for PesaPal IPN source IPs. Switch to POST-type IPN with `pesapalSignature` HMAC verification.  
**Fix (b):** Replace `findOne + save` with atomic `findOneAndUpdate`:
```typescript
const pending = await PendingPayment.findOneAndUpdate(
  { orderTrackingId, paidAt: null },  // filter: only if not yet paid
  { $set: { paidAt: new Date() } },
  { new: true }
);
if (!pending) {
  // Either not found OR already processed — idempotent, return 200
  return res.json({ status: 'already_processed' });
}
// Now safe to apply plan upgrade
```
Also add the missing `paidAt` check to the `/verify` endpoint (SEC-P1-09):
```typescript
if (pending.paidAt) {
  return res.json({ status: 'completed', plan: pending.targetPlan });
}
```
**Breaks if done wrong:** Plan upgrades will silently fail if `findOneAndUpdate` returns null on a legitimate IPN. Log the null case explicitly.  
**Effort:** M

---

### 1.10 Block GITHUB_WEBHOOK_SKIP_VERIFY in Production (S-02)
**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:101`  
**Fix:** Add startup guard:
```typescript
if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true' && process.env.NODE_ENV === 'production') {
  throw new Error('GITHUB_WEBHOOK_SKIP_VERIFY must not be true in production');
}
```
**Effort:** S

---

### 1.11 Add Auth to Autofix Sub-Routes (S-09 / TASK-009)
**File:** `apps/api/src/integrations/autofix/router.ts`  
**Bug:** Sub-routes `/:taskId/status`, `/diff`, `/accept`, `/reject` — confirm `authenticate` middleware is applied and ownership is checked.  
**Fix:** Audit each sub-route. Add `authenticate` and `if (task.userId !== req.user.id) return 403`.  
**Depends on:** 1.6 (per-task Map refactor)  
**Effort:** S

---

### 1.12 Fix GitHub Webhook HMAC (Use Raw Body) (SEC-P1-05)
**File:** `apps/api/src/server.ts`, `apps/api/src/integrations/github-pr-review/webhook-router.ts:90–93`  
**Bug:** `rawBody` is never set; HMAC computed against re-serialized `JSON.stringify(req.body)`.  
**Fix:** In `server.ts`, add a `verify` callback only for the webhook path:
```typescript
app.use('/api/github-pr/webhook', express.raw({ type: 'application/json' }));
// Then in webhook handler, use req.body (raw Buffer) for HMAC
```
Or add the `verify` option to `express.json()` selectively.  
**Effort:** S

---

## PHASE 2 — P0 Data Integrity: Fix Before Handling Money

---

### 2.1 Fix Double Credit Deduction for Async Jobs (DI-P0-01)
**Files:** `apps/api/src/middleware/creditCheck.ts`, `apps/worker/src/worker.ts`  
**Bug:** Async validation deducts credits twice — once in middleware on enqueue, once in worker on completion.  
**Fix:**
1. In `creditCheck.ts`, skip the `reserveAndDeduct` call for the `/async` path (check `req.path.includes('/async')`). Instead, just check that the user HAS enough credits (read-only) without deducting.
2. The worker remains the sole deduction point for async jobs.
3. For `/sync` and `/stream` paths, credit check middleware can still do the immediate deduction (these are synchronous — the worker doesn't process them).

**Breaks if done wrong:** Users on `/sync` and `/stream` paths would get free validations if you remove the middleware deduction for those. Carefully scope the change to only the `/async` path.  
**Effort:** M

---

### 2.2 Add Floor Guard to CreditService.deductActual (DI-P0-02)
**File:** `apps/api/src/services/CreditService.ts` (deductActual method)  
**Bug:** `$inc: { creditBalance: -tokensUsed }` has no floor. Balance can go negative.  
**Fix:**
```typescript
const result = await Credit.findOneAndUpdate(
  { userId, creditBalance: { $gte: tokensUsed } },  // only deduct if enough balance
  { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } },
  { new: true }
);
if (!result) {
  logger.warn('deductActual: insufficient balance, zeroing out', { userId, tokensUsed });
  // Zero out instead of going negative
  await Credit.findOneAndUpdate({ userId }, { $set: { creditBalance: 0 } });
}
```
**Breaks if done wrong:** A worker completing a job where the user barely ran out of credits would fail to deduct. Log this case; do not throw (worker job should still complete).  
**Effort:** S

---

### 2.3 Don't Reset totalUsed on Plan Upgrade (DI-P0-03)
**File:** `apps/api/src/services/CreditService.ts` (setPlan method)  
**Bug:** `setPlan()` resets `totalUsed = 0` and `validationsThisMonth = 0` — destroys billing history.  
**Fix:** Remove the `totalUsed` reset. Only reset `validationsThisMonth` (month counter) and `creditBalance` (new allocation). Add a `planChangeLog` embedded document to record the change:
```typescript
await Credit.findOneAndUpdate(
  { userId },
  {
    $set: { plan, creditBalance: planLimits.monthlyCredits, validationsThisMonth: 0 },
    // Never reset totalUsed — it's a lifetime counter
    $push: { planHistory: { plan, changedAt: new Date(), reason: 'upgrade' } }
  }
);
```
Add `planHistory` array to the `Credit` Mongoose schema.  
**Effort:** M

---

### 2.4 Fix BillingService: Read Plan Limits from plans.ts (DI-P0-04 / C-01)
**File:** `apps/api/src/services/billingService.ts`  
**Bug:** BillingService hardcodes different plan limits than `config/plans.ts`. Two sources of truth will diverge.  
**Fix:** Delete the inline plan limit definitions from BillingService. Import from `config/plans.ts`:
```typescript
import { PLANS } from '../config/plans';
// Replace all hardcoded { pro: { limit: 10000 } } with PLANS.pro.monthlyValidations
```
**Breaks if done wrong:** BillingService method signatures stay the same. Only the internal constants change.  
**Effort:** S

---

### 2.5 Return redirectUrl from PesaPalService.checkout (DI-P0-05)
**File:** `apps/api/src/services/PesaPalService.ts` (checkout method)  
**Bug:** `checkout()` calls `submitOrder()` which returns `{ orderTrackingId, redirectUrl }` but discards `redirectUrl`.  
**Fix:**
```typescript
async checkout(params): Promise<{ orderTrackingId: string; redirectUrl: string }> {
  const { orderTrackingId, redirectUrl } = await this.submitOrder(params);
  return { orderTrackingId, redirectUrl };  // don't drop redirectUrl
}
```
Then in `routes/plan.ts`, use `redirectUrl` from the response instead of constructing it manually.  
**Effort:** S

---

### 2.6 Extend PendingPayment TTL to 72h + Add Reconciliation (DI-P0-06 / DI-P1-06)
**File:** `apps/api/src/models/PendingPayment.ts:29`  
**Fix:** Change `expireAfterSeconds: 86400` → `expireAfterSeconds: 259200` (72 hours). Also schedule a reconciliation Agenda job that every 6 hours queries PesaPal's `getTransactionStatus` for PendingPayment records older than 20 hours with `paidAt = null`.  
**Effort:** M

---

## PHASE 3 — P0 Secrets: Hash Everything at Rest

> Done after Phases 1 and 2 so the auth layer is stable before schema migration.

---

### 3.1 Hash Email Verification OTP (S-08 / SEC-P0-08)
**File:** `apps/api/src/models/User.ts:82`, `apps/api/src/routes/auth.ts`  
**Bug:** `emailVerificationCode` stored as plaintext string in DB.  
**Fix:**
1. In `routes/auth.ts` before saving: `user.emailVerificationCode = crypto.createHash('sha256').update(otp).digest('hex')`
2. On verification: compare `crypto.createHash('sha256').update(submittedCode).digest('hex')` vs stored hash
3. Add `User.schema` field type note: this is now a hex hash, not the raw OTP.

**Effort:** S

---

### 3.2 Migrate Legacy plaintext apiKeys to Hashed (S-03 / TASK-012)
**Files:** `apps/api/src/models/User.ts:68`, `apps/api/src/middleware/auth.ts:49–55`  
**Bug:** `User.apiKeys: [String]` stores raw keys. `auth.ts` still queries `{ apiKeys: apiKey }`.  
**Migration plan (3 steps — do in order):**

**Step 1:** Add `apiKeyHashes` subdocument array to User schema (do not remove `apiKeys` yet). Deploy. `auth.ts` already queries both with `$or`.

**Step 2:** Write a migration script `scripts/migrate-api-keys.ts`:
```typescript
// For every user with apiKeys[], hash each key and push to apiKeyHashes[]
const { hashApiKey } = require('./utils/crypto');
for await (const user of User.find({ 'apiKeys.0': { $exists: true } })) {
  const hashes = user.apiKeys.map(k => ({ hash: hashApiKey(k), createdAt: new Date() }));
  await User.updateOne({ _id: user._id }, {
    $push: { apiKeyHashes: { $each: hashes } },
    $set: { apiKeys: [] }  // clear after hashing
  });
}
```
Run with: `npx ts-node apps/api/src/scripts/migrate-api-keys.ts`

**Step 3:** After confirming all users migrated, remove the `{ apiKeys: apiKey }` branch from `auth.ts` and drop the `apiKeys` field from the schema.

**Breaks if done wrong:** Between Step 1 and Step 3 deploys, both auth paths run in parallel — this is intentional for zero-downtime migration. Do NOT skip Step 2 or all existing API keys stop working.  
**Effort:** M

---

### 3.3 Encrypt BYOK ModelProvider Keys at Rest (S-07 / TASK-013)
**Files:** `apps/api/src/models/ModelProvider.ts:34`, `apps/api/src/routes/modelProviders.ts`  
**Bug:** `ModelProvider.apiKey` stored in plaintext. `GET /model-providers` returns full key to browser.  
**Fix:**
1. Add `ENCRYPTION_KEY` env var (32-byte hex for AES-256-GCM).
2. Create `utils/encryption.ts` with `encrypt(plaintext)` → `{ iv, ciphertext, tag }` and `decrypt({ iv, ciphertext, tag })` → `plaintext`.
3. In ModelProvider schema, change `apiKey: String` to `apiKeyEncrypted: { iv: String, ciphertext: String, tag: String }`.
4. On write (create/update): encrypt before save.
5. On read for AI calls: decrypt server-side only.
6. In `GET /model-providers` response: return only last 4 chars: `key.slice(-4).padStart(key.length, '*')`.
7. Migration script: read all existing ModelProviders, encrypt `apiKey`, save to `apiKeyEncrypted`, clear `apiKey`.

**Breaks if done wrong:** Any AI call that reads the provider key will break until the decrypt path is wired up. The autofix feature uses the configured provider — test autofix after this change.  
**Effort:** L

---

### 3.4 Replace Atlas Cluster Hostname in .env.example (SEC-P1-18)
**File:** `apps/api/.env.example:7`  
**Fix:** Replace `mongodb+srv://joModes:REDACTED@villa-cluster.oiik8cf.mongodb.net/ai_validator` with `mongodb+srv://user:password@your-cluster.mongodb.net/ai_validator`. Rotate the Atlas password immediately regardless.  
**Effort:** S

---

## PHASE 4 — P1 Security and Auth

---

### 4.1 Apply Rate Limiting to ALL Auth Endpoints (S-13 / TASK-015)
**File:** `apps/api/src/routes/auth.ts`  
**Bug:** Zero rate limiting on login, register, OTP, refresh, resend-verification, change-password.  
**Fix:** The infrastructure already exists in `middleware/rateLimit.ts`. Apply it:
```typescript
import { ipRateLimit, createRateLimiter } from '../middleware/rateLimit';

const strictAuthLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });  // 5/15min
const emailLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3 });  // 3/hr

router.post('/login', ipRateLimit, strictAuthLimit, loginHandler);
router.post('/register', ipRateLimit, loginHandler);
router.post('/verify-email', ipRateLimit, strictAuthLimit, verifyEmailHandler);
router.post('/resend-verification', emailLimit, resendHandler);
router.post('/refresh', ipRateLimit, refreshHandler);
```
**Breaks if done wrong:** Overly strict limits will lock out users on slow connections or after natural retries. Use the limits above as a starting point; tune based on real usage.  
**Effort:** S

---

### 4.2 Apply Rate Limiting to Validate Routes (TASK-016)
**File:** `apps/api/src/routes/validate.ts:9`  
**Bug:** `createRateLimiter` and `createBurstLimiter` imported but never instantiated or applied. Comment explicitly disables them.  
**Fix:** Remove the disabling comment. Instantiate and apply per-plan rate limiters:
```typescript
const freeLimiter = createRateLimiter({ windowMs: 60000, max: config.rateLimits.free.rpm });
const proLimiter = createRateLimiter({ windowMs: 60000, max: config.rateLimits.pro.rpm });

function planRateLimit(req: AuthRequest, res: Response, next: NextFunction) {
  const limiter = req.user?.plan === 'pro' ? proLimiter : freeLimiter;
  return limiter(req, res, next);
}

router.post('/sync', authenticate, planRateLimit, ...);
router.post('/stream', authenticate, planRateLimit, ...);
```
**Effort:** S

---

### 4.3 Replace Math.random() OTP with crypto.randomInt (S-18 / TASK-018)
**File:** `apps/api/src/routes/auth.ts:57, 182, 215`  
**Fix:**
```typescript
// Replace Math.floor(100000 + Math.random() * 900000).toString()
import { randomInt } from 'crypto';
const otp = randomInt(100000, 1000000).toString();
```
**Effort:** S

---

### 4.4 Implement Refresh Token Rotation (S-19 / TASK-017)
**File:** `apps/api/src/routes/auth.ts:277`, `apps/api/src/models/User.ts`  
**Bug:** 7-day refresh tokens never rotate; no revocation; stolen tokens are valid for full 7 days.  
**Fix:**
1. Add `tokenVersion: { type: Number, default: 0 }` to User schema.
2. Embed `tokenVersion` in the JWT payload when issuing refresh tokens.
3. On `/auth/refresh`: verify `decoded.tokenVersion === user.tokenVersion`. If mismatch → reject (token was issued before last logout/password-change).
4. On logout and password-change: increment `user.tokenVersion` (invalidates all existing refresh tokens).

**Breaks if done wrong:** Users who have an existing (pre-fix) refresh token will be logged out once on the next refresh. This is acceptable behavior during the migration.  
**Effort:** M

---

### 4.5 Replace TOCTOU Abuse Check with Atomic Method (SEC-P1-03 / TASK-019)
**File:** `apps/api/src/middleware/abuseProtection.ts:28–53`  
**Bug:** `checkAbuse()` and `registerDevice()` are two separate calls. The atomic `checkAndRegisterDevice()` method exists in `AbuseProtectionService` but is never used.  
**Fix:** Replace the two-call pattern with the single atomic call:
```typescript
// Before:
await abuseService.checkAbuse(userId, deviceId);
await abuseService.registerDevice(userId, deviceId);

// After:
await abuseService.checkAndRegisterDevice(userId, deviceId);
```
**Effort:** S

---

### 4.6 Fix Dashboard Auth Catch: Redirect to /login (SEC-P1-04 / TASK-028)
**File:** `apps/dashboard/src/middleware.ts:55–60`  
**Fix:** Change the catch block from `redirect('/dashboard')` to `redirect('/login?next=' + encodeURIComponent(pathname))`.  
**Effort:** S

---

### 4.7 Add Account Status Check to Refresh Endpoint (SEC-P2-07 / TASK-027)
**File:** `apps/api/src/routes/auth.ts:321`  
**Fix:** After `User.findById(decoded.sub)`, add:
```typescript
if (user.status !== 'active') {
  throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
}
```
**Effort:** S

---

### 4.8 Remove Privacy Mode Override (S-27 / L-01)
**File:** `apps/api/src/orchestrator/index.ts` (buildVillaAiInput function)  
**Bug:** `effectivePrivacyMode: 'third-party-allowed'` hardcoded, ignoring user's `privacyMode` preference.  
**Fix:**
```typescript
// Replace:
effectivePrivacyMode: 'third-party-allowed',
// With:
effectivePrivacyMode: input.privacyMode === 'local-only' ? 'local-only' : 'third-party-allowed',
```
Then in `runner.ts`: when `effectivePrivacyMode === 'local-only'`, skip all remote AI validators. Run only local validators (ESLint, TypeScript, tree-sitter).  
**Effort:** S

---

### 4.9 Remove Debug/Admin Credential Exposure (SEC-P1-12 / TASK-030)
**Files:** `apps/api/src/scripts/create-admin.ts:19–23, 83`, `apps/api/src/scripts/reset-credits.ts:11`  
**Fixes:**
- `create-admin.ts`: Remove hardcoded `'AdminPass123!'`. Accept password from `process.env.ADMIN_PASSWORD` or CLI arg. Remove the `console.log` that prints the password.
- `reset-credits.ts`: Remove hardcoded personal email and production payment UUID. Accept from env vars.

**Effort:** S

---

### 4.10 Remove NEXT_PUBLIC_API_URL from Server-Side Routes (SEC-P0-16 / TASK-029)
**Files:** `apps/dashboard/src/app/api/auth/login/route.ts` and 5 other route files  
**Fix:** Replace `process.env.NEXT_PUBLIC_API_URL` with `process.env.API_URL` in all server-side Next.js route handlers. Add startup validation:
```typescript
const API_URL = process.env.API_URL;
if (!API_URL) throw new Error('API_URL must be set in server-side env');
```
**Effort:** S

---

### 4.11 Remove NEXT_PUBLIC_API_KEY Hardcoded Fallback (TASK-029 / SEC-P2-06)
**File:** `apps/dashboard/src/lib/api-config.ts:10`  
**Fix:** Remove `|| 'dashboard-key'`. Dashboard should use JWT cookies for auth, not an API key.  
**Effort:** S

---

### 4.12 Move Autofix Snapshot Store Out of /tmp (SEC-P0-15)
**File:** `apps/api/src/integrations/autofix/snapshot-store.ts:6`  
**Fix:**
```typescript
import os from 'os';
import path from 'path';
import fs from 'fs';

const SNAPSHOTS_DIR = path.join(os.homedir(), '.villa-autofix');
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true, mode: 0o700 });
const SNAPSHOTS_FILE = path.join(SNAPSHOTS_DIR, 'snapshots.json');
```
**Effort:** S

---

## PHASE 5 — P1 Data Integrity and API Bugs

---

### 5.1 Fix /validate/sync Infinite Polling Loop (API-P0-02 / TASK-037)
**File:** `apps/api/src/routes/validate.ts:472–488`  
**Bug:** `while(true)` with 200ms sleep, no timeout. Hangs Express workers indefinitely on stalled jobs.  
**Fix:** Add 120-second maximum:
```typescript
const MAX_WAIT_MS = 120_000;
const started = Date.now();
while (true) {
  if (Date.now() - started > MAX_WAIT_MS) {
    return res.status(202).json({ jobId, message: 'Job still processing. Poll /validate/result/:jobId' });
  }
  // ... existing poll logic
}
```
**Effort:** S

---

### 5.2 Convert Batch Job Loop to Bulk Insert (API-P0-03 / TASK-010)
**File:** `apps/api/src/routes/validate.ts:761–773`  
**Bug:** Loop calls `queueService.addJob()` with `await` for each file — 100 sequential DB round-trips.  
**Fix:** Collect all job data objects then call a new `queueService.addJobs(jobs[])` method that does a single `agenda.agenda.jobs()` bulk insert, or run them all via `Promise.all()` (parallel, not serial).  
**Effort:** S

---

### 5.3 Cap Concurrency on /validate/scoped-sync (API-P0-04)
**File:** `apps/api/src/routes/validate.ts:609`  
**Bug:** `Promise.all()` fires up to 25 parallel AI calls with no concurrency cap.  
**Fix:**
```typescript
import pLimit from 'p-limit';
const limit = pLimit(req.user?.plan === 'pro' ? 5 : 3);
const results = await Promise.all(files.map(f => limit(() => orchestrateValidation(f))));
```
Add `p-limit` to `apps/api/package.json`.  
**Effort:** S

---

### 5.4 Add Zod Validation and Rate Limit to /auth/verify-email (API-P0-01)
**File:** `apps/api/src/routes/auth.ts:99`  
**Bug:** Only manual `if (!email || !code)` check. No Zod schema.  
**Fix:**
```typescript
import { z } from 'zod';
import { validateRequest } from '../middleware/validation';

router.post('/verify-email',
  validateRequest(z.object({
    email: z.string().email(),
    code: z.string().length(6).regex(/^\d+$/)
  })),
  verifyEmailHandler
);
```
**Effort:** S

---

### 5.5 Add lastSeen to DeviceFingerprint Schema (DI-P1-01 / TASK-023)
**File:** `apps/api/src/models/DeviceFingerprint.ts:9`  
**Fix:**
```typescript
const DeviceFingerprintSchema = new Schema({
  // ... existing fields ...
  lastSeen: { type: Date, default: Date.now }
});
```
**Effort:** S

---

### 5.6 Add Enum Constraint to Validation.fileType (DI-P1-02)
**File:** `apps/api/src/models/Validation.ts:49`  
**Fix:**
```typescript
fileType: { type: String, enum: ['code', 'text', 'design'] }
```
**Effort:** S

---

### 5.7 Add Unique Constraint to ModelProvider (DI-P1-04 / TASK-025)
**File:** `apps/api/src/models/ModelProvider.ts:53`  
**Fix:** Change `unique: false` → `unique: true` on the compound index `{ userId, provider, name }`. Run a deduplication script before enabling: `db.modelproviders.aggregate([...{ $group }...])` to find and delete any duplicate records.  
**Effort:** S

---

### 5.8 Fix Health Check: Use readyState Not connectDatabase (API-P1-02)
**File:** `apps/api/src/routes/health.ts:28`  
**Fix:**
```typescript
import mongoose from 'mongoose';
// Replace connectDatabase() call with:
const isDbConnected = mongoose.connection.readyState === 1;
```
**Effort:** S

---

### 5.9 Make Stream Credit Deduction Awaited (DI-P1-10)
**File:** `apps/api/src/services/ValidationStreamManager.ts`  
**Bug:** `CreditService.deductActual().catch(...)` is fire-and-forget. MongoDB outage = free validations.  
**Fix:** `await CreditService.deductActual(userId, tokensUsed)`. Wrap in try/catch with retry logic (3 attempts, exponential backoff). Only treat as failure after all retries exhausted.  
**Effort:** S

---

### 5.10 Fix Feedback Route Order (L-17)
**File:** `apps/api/src/routes/feedback.ts`  
**Bug:** `GET /stats/summary` is registered AFTER `GET /:issueId`. Express matches `:issueId = "stats"` and misroutes it.  
**Fix:** Move the `GET /stats/summary` route registration BEFORE the `GET /:issueId` route.  
**Effort:** S

---

### 5.11 Add Timeouts to All Outbound HTTP Calls (SEC-P1-16 / TASK-036)
**Files:** `apps/api/src/services/PesaPalService.ts`, `apps/api/src/integrations/github-pr-review/github-app-auth.ts`, `apps/api/src/routes/agent.ts:83`  
**Fix:** Add `AbortSignal.timeout(ms)` to all `fetch()` calls:
```typescript
const response = await fetch(url, {
  signal: AbortSignal.timeout(15_000),  // 15s for AI calls, 10s for PesaPal/GitHub
  ...
});
```
**Effort:** S

---

### 5.12 Remove PII Console.log from Register Route (SEC-P1-17)
**File:** `apps/dashboard/src/app/api/auth/register/route.ts:16`  
**Fix:** Delete `console.log('Register attempt:', { email: body.email, ... })`.  
**Effort:** S

---

### 5.13 Fix PendingPayment.amount: Use Integer Cents (TASK-021)
**File:** `apps/api/src/models/PendingPayment.ts:19`  
**Bug:** `amount: Number` stores monetary values as IEEE 754 float.  
**Fix:** Store as integer cents:
```typescript
amount: { type: Number, min: 0, validate: { validator: Number.isInteger } }
```
Update all callers to multiply by 100 on write and divide by 100 on read.  
**Effort:** M (need to audit all PendingPayment.amount write sites)

---

## PHASE 6 — Fix Broken Features (Dead Code)

---

### 6.1 Fix the 3 Autofix Bugs (D-04 / TASK-032)
These are the 3 bugs that cause Cline to apply a fix and immediately revert it 3.5 seconds later. All 3 are in the Cline fork's modified source files.

**Bug 1 — workspacePath cleared inside initTask:**  
**File:** `cline-main/cline-main/src/core/task/index.ts`  
The `workspacePath` property is cleared or reset during `initTask()`. Find where it's set to empty string or undefined and preserve it.

**Bug 2 — FileEditProvider.saveDocument() returns false for empty strings:**  
**File:** `cline-main/cline-main/src/integrations/editor/FileEditProvider.ts`  
When the new file content is an empty string (e.g., a legitimate file clear), `saveDocument()` treats it as a "no content" condition and returns `false`. Fix:
```typescript
// Don't use falsy check — empty string IS valid content
if (content === undefined || content === null) return false;
// NOT: if (!content) return false;
```

**Bug 3 — DiffViewProvider.saveChanges() ignores saveDocument() return value:**  
**File:** `cline-main/cline-main/src/integrations/editor/DiffViewProvider.ts`  
`saveChanges()` calls `saveDocument()` but doesn't check its return value. If `saveDocument()` returns false (fix not saved), the change is counted as done and the revert timer fires.
```typescript
const saved = await fileEditProvider.saveDocument(filePath, newContent);
if (!saved) {
  throw new Error(`Failed to save changes to ${filePath}`);
}
```

**After fixing:** Rebuild the Cline fork bundle:
```bash
cd cline-main/cline-main
npm run build:autofix  # or whatever the build script is for dist-autofix/
```
**Effort:** M

---

### 6.2 Register QuickFix Providers in extension.ts (D-05 / TASK-046)
**File:** `extensions/vscode/src/extension.ts`  
**Bug:** `QuickFixProvider`, `CodeActionProvider`, `FixCodeActionProvider`, `FixCodeLensProvider`, etc. all exist with implementations but are not registered in `activate()`.  
**Fix:**
```typescript
import { QuickFixProvider } from './quickFix/QuickFixProvider';
import { FixCodeLensProvider } from './quickFix/FixCodeLensProvider';

context.subscriptions.push(
  vscode.languages.registerCodeActionsProvider('*', new QuickFixProvider()),
  vscode.languages.registerCodeLensProvider('*', new FixCodeLensProvider()),
);
```
Rebuild the extension after registering.  
**Effort:** M

---

### 6.3 Fix Validator Allowlist: Remove Claude-Only Filter (D-02 / C-02 / B-10)
**File:** `apps/api/src/validators/index.ts`  
**Bug:** `getValidatorInstances()` has a hardcoded allowlist that filters to only `claude`/`anthropic-claude`. ESLint, TypeScript, tree-sitter validators load but are silently filtered.  
**Fix:** Make the allowlist configuration-driven:
```typescript
const disabledValidators = (process.env.DISABLED_VALIDATORS || '').split(',').filter(Boolean);
return allValidators.filter(v => !disabledValidators.includes(v.id));
```
Remove the hardcoded `['claude', 'anthropic-claude']` filter.  
**Effort:** S

---

### 6.4 Fix WorkspaceGraphManager Singleton (C-08 / L-13 / TASK-045)
**File:** `apps/api/src/services/WorkspaceGraphManager.ts`  
**Bug:** `getWorkspaceGraphManager(workspaceRoot)` returns the singleton from the FIRST call for all subsequent calls regardless of `workspaceRoot`.  
**Fix:** Use a `Map<string, WorkspaceGraphManager>`:
```typescript
const instances = new Map<string, WorkspaceGraphManager>();

export function getWorkspaceGraphManager(workspaceRoot: string): WorkspaceGraphManager {
  if (!instances.has(workspaceRoot)) {
    instances.set(workspaceRoot, new WorkspaceGraphManager(workspaceRoot));
  }
  return instances.get(workspaceRoot)!;
}
```
**Effort:** S

---

### 6.5 Fix Security DiagnosticTag (SEC-P2-05)
**File:** `extensions/vscode/src/diagnostics/DiagnosticsManager.ts:73–75`  
**Bug:** Security issues assigned `DiagnosticTag.Unnecessary` which renders as dimmed/strikethrough — worst possible style for security findings.  
**Fix:** Remove the `Unnecessary` tag for security-category diagnostics. Use no tag (solid underline):
```typescript
tags: issue.category === 'security' ? [] : [vscode.DiagnosticTag.Unnecessary]
```
**Effort:** S

---

## PHASE 7 — P2 Technical Debt and Configuration

---

### 7.1 Fix CI: Replace npm ci with pnpm (CF-09 / TASK-031)
**File:** `.github/workflows/ci.yml`  
**Fix:** Add `pnpm/action-setup@v4` step and replace every `npm ci` with `pnpm install --frozen-lockfile`. Replace non-existent test scripts with real ones. Fix the unit-test matrix to remove `validators/multi-llm-ensemble`.  
**Effort:** M

---

### 7.2 Fix QUEUE_CONCURRENCY Default (CF-07 / TASK-034)
**File:** `apps/api/src/config/index.ts:62`  
**Fix:** Change default from `50` to `5`:
```typescript
concurrency: parseInt(process.env.QUEUE_CONCURRENCY || process.env.AGENDA_CONCURRENCY || '5'),
```
Also unify the variable name — accept both `QUEUE_CONCURRENCY` and `AGENDA_CONCURRENCY` as documented.  
**Effort:** S

---

### 7.3 Fix PORT Default Mismatch (CF-06)
**File:** `apps/api/src/config/index.ts:39`  
**Fix:** Change `parseInt(process.env.PORT || '3001')` → `parseInt(process.env.PORT || '3000')` to match render.yaml, README, and documentation.  
**Effort:** S

---

### 7.4 Create Worker .env.example (CF-08 / TASK-033)
**File:** `apps/worker/.env.example` (create new)  
**Fix:** Create with all required variables: `MONGODB_URI`, `PLATFORM_PROVIDER`, `PLATFORM_API_KEY`, `PLATFORM_BASE_URL`, `PLATFORM_MODEL`, `QUEUE_DRIVER`, `AGENDA_CONCURRENCY`, `AGENDA_POLL_INTERVAL`, `DISK_CACHE_DIR`, `DISABLED_VALIDATORS`.  
**Effort:** S

---

### 7.5 Remove Committed .vsix Files (AR-09 / TASK-052)
**Fix:**
```bash
echo '*.vsix' >> .gitignore
git rm --cached extensions/*.vsix
git commit -m "remove committed VSIX binaries from tracking"
```
Store releases in GitHub Releases only.  
**Effort:** S

---

### 7.6 Remove Duplicate Lock Files (CF-15)
**Fix:** `git rm pnpm-lock.yaml.* && echo 'pnpm-lock.yaml.*' >> .gitignore`  
**Effort:** S

---

### 7.7 Add LRU Eviction to ValidationCache (DI-P1-07)
**File:** `apps/api/src/services/ValidationCache.ts`  
**Fix:** Replace the Map-based cache with `lru-cache` package:
```typescript
import { LRUCache } from 'lru-cache';
const cache = new LRUCache<string, CachedResult>({ max: 1000, ttl: ttlMs });
```
**Effort:** S

---

### 7.8 Fix DiskCache Atomic Writes (DI-P1-08)
**File:** `apps/api/src/services/DiskCache.ts` (set method)  
**Fix:** Write to `.tmp` file then rename (atomic on POSIX):
```typescript
const tmpFile = `${filePath}.tmp.${Date.now()}`;
await fs.writeFile(tmpFile, JSON.stringify(entry));
await fs.rename(tmpFile, filePath);
```
**Effort:** S

---

### 7.9 Add Duplicate timestamp Field Removal (DI-P2-01 / TASK-043)
**File:** `apps/api/src/models/Feedback.ts:44`  
**Fix:** Remove `timestamp` field. Update all queries on `Feedback` to use `createdAt`.  
**Effort:** S

---

### 7.10 Add TTL to Non-Cache Validation Records (DI-P2-02 / TASK-044)
**File:** `apps/api/src/models/Validation.ts`  
**Fix:** In the pre-save hook, set `expiresAt` for ALL validation documents (not just cache hits):
```typescript
if (!this.expiresAt) {
  this.expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);  // 90 days
}
```
Also add TTL index to `ValidationResult` collection.  
**Effort:** S

---

### 7.11 Include Zod Error Details in API Responses (API-P2-01 / TASK-035)
**File:** `apps/api/src/middleware/validation.ts:17–19`  
**Fix:**
```typescript
// Before: return next(new AppError('Validation failed', 400, 'VALIDATION_ERROR'));
// After:
return res.status(400).json({
  success: false,
  error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: errors.array() }
});
```
**Effort:** S

---

### 7.12 Fix Turbo Cache Config (AR-08 / TASK-054)
**File:** `turbo.json`  
**Fix:** Set `cache: false` for `start`, `dev`, and `clean` tasks. Only `build`, `test`, and `lint` should be cached.  
**Effort:** S

---

### 7.13 Fix Dashboard Workspace Filter (TASK-057)
**File:** `package.json` (root scripts)  
**Bug:** `--filter=@ai-validator/dashboard` matches nothing. Dashboard package name is `ai-validator-dashboard`.  
**Fix:** Either rename dashboard package to `@ai-validator/dashboard` in `apps/dashboard/package.json`, OR update all root script filter flags to `--filter=ai-validator-dashboard`.  
**Effort:** S

---

### 7.14 Add Agenda Job Retry Config (API-P2-03)
**File:** `apps/worker/src/worker.ts:27`  
**Fix:**
```typescript
agenda.define('ai-validation', { attempts: 3, backoff: { type: 'exponential', delay: 5000 } }, handler);
```
**Effort:** S

---

### 7.15 Remove ConfigurationManager apiKey Exposure (SEC-P2-04 / TASK-042)
**File:** `extensions/vscode/src/config/ConfigurationManager.ts:28`  
**Fix:** Remove `apiKey: this.get('apiKey')` from `getAll()`. API keys must only be retrieved via `SecretsManager.getApiKey()`.  
**Effort:** S

---

### 7.16 Fix Email HTML Escaping (SEC-P1-14)
**File:** `apps/api/src/services/EmailService.ts` (sendIssueReport)  
**Fix:** Replace the single-character `<` escape with a full HTML escape function. Add `he` package or use a simple helper:
```typescript
function escapeHtml(s: string) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
          .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
```
**Effort:** S

---

### 7.17 Enable Email Redaction in Orchestrator (SEC-P1-15)
**File:** `apps/api/src/orchestrator/index.ts`  
**Fix:** Change `redactEmails: false` → `redactEmails: true` in the `redactSensitiveData()` call.  
**Effort:** S

---

### 7.18 Fix CLI execSync Command Injection (SEC-P2-09)
**File:** `apps/cli/src/agent/fileScan.ts:58–59`  
**Fix:**
```typescript
// Before: execSync('git diff --name-only HEAD', { cwd: root })
// After:
import { execFileSync } from 'child_process';
execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root });
```
**Effort:** S

---

## PHASE 8 — Tests (After Fixes Are Stable)

---

### 8.1 Fix CI Pipeline (TEST-P0-01 / TASK-031)
Covered in 7.1 above. Priority: fix before any other test work.

### 8.2 Add supertest Auth Integration Tests (TEST-P0-02 / TASK-040)
**File:** `apps/api/src/__tests__/auth.test.ts` (create)  
Cover: missing token returns 401, expired token rejected, tampered token rejected, admin route blocked for non-admin, plan-based access.  
**Effort:** M

### 8.3 Add CreditService Unit Tests (TEST-P1-05 / TASK-039)
**File:** `apps/api/src/__tests__/creditService.test.ts` (create)  
Cover: sufficient deduction, insufficient deduction (floor guard), refund on failure, month boundary reset, concurrent deduction idempotency.  
**Effort:** M

### 8.4 Add Jest Config to VS Code Extension (TEST-P1-06)
**File:** `extensions/vscode/jest.config.ts` (create), add `"test": "jest"` to package.json  
**Effort:** S

### 8.5 Parameterize E2E Test (TEST-P2-01)
**File:** `apps/api/test-e2e-autofix.mjs`  
Replace hardcoded credentials/paths with `process.env.TEST_EMAIL`, `process.env.TEST_PASSWORD`, `process.env.TEST_REPO`.  
**Effort:** S

---

## Execution Order Summary

```
Phase 1: P0 Security (1.1–1.12)          ← Start here, these are independent
Phase 2: P0 Data Integrity (2.1–2.6)     ← Coordinate 2.1 carefully (double-billing)
Phase 3: Secrets & Migration (3.1–3.4)   ← 3.2 requires 3-step migration
Phase 4: P1 Security & Auth (4.1–4.12)   ← After Phase 1 auth layer is stable
Phase 5: P1 API Bugs (5.1–5.13)          ← Independent, can overlap with Phase 4
Phase 6: Broken Features (6.1–6.5)       ← 6.1 requires cline-main rebuild
Phase 7: Technical Debt (7.1–7.18)       ← Anytime, no dependencies on earlier phases
Phase 8: Tests (8.1–8.5)                 ← After fixes are stable
```

## Quick-Win List (< 1h each, safe to do first)

These are the lowest-risk, highest-value single-line or 2–3 line fixes:

| # | Fix | File | Risk |
|---|-----|------|------|
| 1 | Block GITHUB_WEBHOOK_SKIP_VERIFY in prod | `webhook-router.ts` | None |
| 2 | Add `authenticate` to `/discover` | `validate.ts:297` | Low |
| 3 | Add `authenticate` to stream status + delete | `validate.ts:1047,1150` | Low |
| 4 | Replace `Math.random()` OTP | `auth.ts:57,182,215` | None |
| 5 | Fix feedback route order | `feedback.ts` | None |
| 6 | Add account status check to refresh | `auth.ts:321` | None |
| 7 | Remove `console.log` of email in register | `dashboard register/route.ts:16` | None |
| 8 | Remove `privacyMode` override | `orchestrator/index.ts` | Low |
| 9 | Fix `parseCorsOrigins` return `false` not `[]` | `config/index.ts` | Low |
| 10 | Fix health check `readyState` | `health.ts:28` | None |
| 11 | Fix PORT default 3001 → 3000 | `config/index.ts:39` | Low |
| 12 | Fix QUEUE_CONCURRENCY default 50 → 5 | `config/index.ts:62` | Low |
| 13 | Remove duplicate `timestamp` in Feedback | `models/Feedback.ts` | None |
| 14 | Fix security DiagnosticTag | `DiagnosticsManager.ts:73` | None |
| 15 | Fix feedback route order (`/stats/summary` before `/:issueId`) | `feedback.ts` | None |

---

*End of plan. 57 tasks across 8 phases covering all 154 bugs from the master register.*
