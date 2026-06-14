# Implementation Rules — Villa Code (AI Validator)

> Rules derived from real findings in the codebase. Every rule has a source.
> Follow all rules. Do not skip any to save time.

---

## 1. Auth Rules

**R-AUTH-01**: Every route that reads or writes user data, credits, or AI resources MUST have `authenticate` as its first middleware. No exceptions.
- Source: 4 unauthenticated routes found in scan (SEC-P0-11, SEC-P0-12)

**R-AUTH-02**: Never derive `userId` from `req.body`, `req.query`, or `req.params`. Always use `req.user.id` (set by the `authenticate` middleware from the verified JWT).
- Source: Pattern confirmed correct in existing routes; flagged as a risk if new code deviates

**R-AUTH-03**: When adding a new webhook endpoint, always verify the provider's HMAC signature before processing the payload. Never add a bypass flag.
- Source: `GITHUB_WEBHOOK_SKIP_VERIFY` is a P0 security vulnerability (SEC-P0-02)

**R-AUTH-04**: Rate limiting middleware MUST be applied before any new auth-related route. Use `ipRateLimit` from `middleware/rateLimit.ts` as the minimum. For login specifically, add a per-email limiter.
- Source: No rate limiting is applied anywhere in the current codebase (SEC-P0-13)

**R-AUTH-05**: When adding any route to `integrations/autofix/router.ts`, apply `authenticate` per-route OR add `router.use(authenticate)` at the top of the router file.
- Source: Autofix status/diff/accept/reject endpoints may be unauthenticated (SEC-P0 risk F-03)

---

## 2. Database Rules

**R-DB-01**: Never store sensitive values in plaintext in MongoDB. This includes: API keys, tokens, OTPs, passwords, secrets. Encrypt with AES-256-GCM before write. Decrypt server-side only when needed.
- Source: `ModelProvider.apiKey` (plaintext, P0), `emailVerificationCode` (plaintext OTP, P0)

**R-DB-02**: Never store monetary amounts as `Number` (float). Use integer cents/tokens or `Schema.Types.Decimal128`.
- Source: `PendingPayment.amount` uses float (P0)

**R-DB-03**: For operations that write to more than one collection, use a Mongoose session + transaction.
- Source: PesaPal IPN handler writes User + Credit + PendingPayment as separate operations — TOCTOU risk

**R-DB-04**: When adding a new FK field, use `{ type: String }` for now (the existing pattern — do NOT use ObjectId unless you also write a migration for all existing documents).
- Source: All FK fields are String; changing to ObjectId requires data migration

**R-DB-05**: Do not call `BillingService` for anything that must survive a process restart. Use `CreditService` for all billing logic.
- Source: `BillingService` is in-memory only (Phase 05 finding)

**R-DB-06**: When creating a new collection/model, always add `timestamps: true` and define appropriate indexes before the first deploy.
- Source: Missing indexes and timestamps found on existing models

**R-DB-07**: There is no migration framework. Document every schema change in the PR description with: (1) what changed, (2) whether existing data needs backfill, (3) how to roll back.
- Source: Phase 02 finding — no migration framework exists

---

## 3. Security Rules

**R-SEC-01**: Never use a hardcoded fallback for security-critical env vars. Throw at startup if unset.
```typescript
// WRONG
const secret = process.env.JWT_SECRET || 'default-secret';
// CORRECT
const secret = process.env.JWT_SECRET ?? (() => { throw new Error('JWT_SECRET is required') })();
```
- Source: `config/index.ts:53`, `utils/crypto.ts:3` (SEC-P0-05, SEC-P0-14)

**R-SEC-02**: `CORS_ORIGINS` must be set in production. An empty array causes `cors()` to reflect all origins with credentials — equivalent to wildcard CORS. Throw at startup if unset in production.
- Source: SEC-P0-06

**R-SEC-03**: Any endpoint that accepts a filesystem path (`workspaceRoot`, `filePath`, etc.) must validate that the resolved path starts with an allowed base directory.
```typescript
const resolved = path.resolve(workspaceRoot);
if (!resolved.startsWith(ALLOWED_BASE_DIR)) {
  throw new AppError('Invalid workspace path', 400, 'INVALID_PATH');
}
```
- Source: `validate/discover` and `autofix/router.ts` (SEC-P0-09, SEC-P0-11)

**R-SEC-04**: Use `crypto.randomInt()` for all OTP/code generation. Never use `Math.random()`.
- Source: Email verification code uses `Math.random()` (SEC-P1-04)

**R-SEC-05**: Never return `ModelProvider.apiKey` in plaintext from any GET endpoint. Return only the last 4 chars masked: `"...${key.slice(-4)}"`.
- Source: `GET /api/v1/model-providers` returns plaintext keys (SEC-P0-07)

**R-SEC-06**: Never add a test, debug, or skip flag to webhook signature verification without a production block.
- Source: `GITHUB_WEBHOOK_SKIP_VERIFY` pattern (SEC-P0-02)

---

## 4. Error Handling Rules

**R-ERR-01**: All route handlers must use `AppError` for expected business errors. Use `next(error)` to pass to the central `errorHandler`. Never call `res.status().json()` directly in a catch block.

**R-ERR-02**: Never expose raw Mongoose/MongoDB error messages to clients. Let `errorHandler.ts` sanitize them.

**R-ERR-03**: When calling `validateRequest(schema)`, the Zod schema must include field-level error messages. Update `middleware/validation.ts` to include `details: errors` in the `AppError` response — the current code discards them.
- Source: `middleware/validation.ts:17` (P2 finding)

**R-ERR-04**: Every integration call (PesaPal, AI provider, email) must have a timeout set on the HTTP client. No indefinite hangs.
- Source: `pesapalFetch()` and `agent/plan` fetch calls have no timeout (Phase 07 findings)

---

## 5. API Rules

**R-API-01**: Every new POST/PATCH/PUT route must have `validateRequest(schema)` with a Zod schema that validates all body fields.

**R-API-02**: Response shape must always be `{ success: true, data: { ... } }` (success) or `{ success: false, error: { code, message } }` (error). Never return a bare object.

**R-API-03**: Rate limiting must be applied to any new endpoint that: (a) authenticates users, (b) sends emails, (c) initiates payments, or (d) calls external AI APIs.

**R-API-04**: Any new endpoint that performs a state transition (e.g., payment confirmation, plan change, job status update) must be idempotent. Check for prior state before applying the change.

**R-API-05**: Do not add `?token=` query parameter paths to any new endpoint. Tokens in URLs appear in logs. Use `Authorization: Bearer` header only.
- Source: SEC-P1-06

---

## 6. Testing Rules

**R-TEST-01**: Fix CI before adding new tests. All CI jobs currently fail due to `npm ci` in a pnpm repo. Replace with `pnpm install --frozen-lockfile`.
- Source: Phase 09 finding (P0)

**R-TEST-02**: New service methods must have at least one test covering the error path (what happens when the DB call fails, when the external API is down).

**R-TEST-03**: New auth-protected routes must have a test that calls the endpoint WITHOUT an auth header and asserts a 401 response.

**R-TEST-04**: Financial operations (credit deduction, payment confirmation) must have tests that verify the atomic check condition — specifically that a concurrent call does NOT double-deduct.

**R-TEST-05**: Do not mock MongoDB in integration tests. Use `mongodb-memory-server` or a test Atlas cluster. Mocking hides real query bugs.
- Source: Phase 09 recommendation

---

## 7. Integration Rules

**R-INT-01**: Verify webhook signatures before processing. Never trust the payload alone.

**R-INT-02**: All outbound HTTP calls must set a timeout (recommend 10–30 seconds for AI, 5 seconds for payment APIs).

**R-INT-03**: Payment confirmation logic must be idempotent. Check `paidAt` before applying upgrade. Wrap the check-and-update in a MongoDB transaction to eliminate TOCTOU.

**R-INT-04**: Never persist BYOK API keys. Process them inline and discard. (This is the existing correct behavior in `QueueService.computeJobData()` — preserve it.)

**R-INT-05**: After changing any file in `cline-main/cline-main/src/`, you MUST rebuild the dist bundle before the change takes effect. The API loads the compiled `.cjs` file at runtime.

---

## 8. Performance Rules

**R-PERF-01**: Never run N parallel AI calls without a concurrency limit. Use the `maxConcurrency` option in stream-session or add a semaphore. Unbounded `Promise.all()` on user-controlled file lists can exhaust API quotas instantly.
- Source: `POST /validate/scoped-sync` uses `Promise.all()` with no limit (Phase 04 finding)

**R-PERF-02**: Do not loop over items adding Agenda jobs one at a time. Use `agenda.every()` bulk patterns or batch the enqueue.
- Source: `POST /validate/batch` iterates files sequentially (N+1 queue writes)

**R-PERF-03**: When querying MongoDB by `userId`, the query must be covered by an index. Check the model's index definitions before writing a new query.

---

## 9. Stack-Specific Rules

**R-STACK-01**: The queue is Agenda.js + MongoDB. Do not introduce BullMQ, Redis, or other queue dependencies without updating both API and worker and all deployment configs.

**R-STACK-02**: The cache is DiskCache (filesystem). Do not assume Redis cache availability. DiskCache is not shared between worker processes — cache warm-up on one process does not help another.

**R-STACK-03**: The worker depends on `@ai-validator/api` at runtime. Build the API first, then the worker. Turborepo handles this order in `pnpm build`.

**R-STACK-04**: The dashboard package is `ai-validator-dashboard` (not scoped). Turborepo filter must be `--filter=ai-validator-dashboard`, not `--filter=@ai-validator/dashboard`.

**R-STACK-05**: Always use `pnpm`, never `npm`, in this repo. The lockfile is `pnpm-lock.yaml` and the workspace protocol `workspace:*` is pnpm-specific.
