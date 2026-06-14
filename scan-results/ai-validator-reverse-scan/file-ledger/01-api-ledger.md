# API File & Function Ledger — apps/api/src/

Generated: 2026-06-12  
Scope: every `.ts` file under `apps/api/src/` (88 files total, including `.d.ts` stubs skipped below since they contain no logic)

---

## Table of Contents

1. [Entry Point](#1-entry-point)
2. [Config Layer](#2-config-layer)
3. [Middleware](#3-middleware)
4. [Models (MongoDB Schemas)](#4-models)
5. [Routes](#5-routes)
6. [Orchestrator](#6-orchestrator)
7. [Validators](#7-validators)
8. [Reasoner](#8-reasoner)
9. [Services](#9-services)
10. [WebSocket](#10-websocket)
11. [Utils](#11-utils)
12. [Integrations — Autofix](#12-integrations--autofix)
13. [Integrations — GitHub PR Review](#13-integrations--github-pr-review)
14. [Scripts (ops/one-shot)](#14-scripts)
15. [Known Flaws Summary](#15-known-flaws-summary)

---

## 1. Entry Point

### `src/server.ts`

**Purpose:** Bootstrap Express server, Socket.IO, DB, disk cache, and validators. Binds port *before* any async I/O so cloud port-scanners succeed immediately.

**Key imports:** `express`, `cors`, `helmet`, `compression`, `morgan`, `socket.io`, `./config/database`, `./config/logger`, `./middleware/errorHandler`, `./routes`, `./websocket`, `./validators`, `./validators/manager`, `./config`, `./services/DiskCache`

**Exports:** none (side-effect module — calls `startServer()`)

#### `startServer(): Promise<void>`

| Item | Detail |
|------|--------|
| Signature | `async function startServer(): Promise<void>` |
| Purpose | Create Express + HTTP + Socket.IO; mount middleware; bind port; then async-initialise DB, DiskCache, validators |
| DB collections | none directly |
| External APIs | none |
| Auth assumptions | none (sets up auth middleware) |
| Side effects | Binds TCP port, logs startup events, registers SIGTERM/SIGINT handlers |
| Errors thrown | `process.exit(1)` on fatal DB failure or uncaught top-level error |
| Known flaws | **[P1]** `DiskCache.init().then(() => loadValidators())` chain error is only logged, not re-thrown — validator load failures are silently swallowed. **[P2]** DB retry only handles `ETIMEOUT`/`ENOTFOUND`; other transient errors (e.g. auth errors) cause immediate exit. |

---

## 2. Config Layer

### `src/config/index.ts`

**Purpose:** Assemble typed `Config` object from environment variables. Guards JWT secret in production.

**Key imports:** `@ai-validator/shared/types` (Config type)

**Exports:** `config: Config`

#### Inline logic (module-level)

| Item | Detail |
|------|--------|
| `parseCorsOrigins()` | Reads `CORS_ORIGINS` env; falls back to `[]` in production if unset (warns but does NOT error) |
| JWT secret IIFE | Throws `Error` at module load time if `NODE_ENV=production` and `JWT_SECRET` is absent |
| Auth assumptions | Assumes `JWT_SECRET` ≥ 32 chars only in production; development falls back to a hardcoded insecure default |
| Known flaws | **[P1]** `MONGODB_URI` absence in production only produces a `console.warn`, not a throw — DB will silently use localhost fallback and fail at runtime. **[P2]** `config.ai.anthropic` is undefined when `ANTHROPIC_API_KEY` is absent; code elsewhere uses optional-chaining but some paths do not check. |

---

### `src/config/database.ts`

**Purpose:** Connect/disconnect Mongoose. Registers connection event listeners once.

**Key imports:** `mongoose`, `./index`, `./logger`

**Exports:** `connectDatabase(): Promise<void>`, `closeDatabase(): Promise<void>`

#### `connectDatabase()`

| Item | Detail |
|------|--------|
| DB collections | Uses `config.database.mongoUri` + `config.database.dbName` |
| Side effects | Registers Mongoose connection event listeners (once guard via `listenersRegistered`); opens persistent connection pool (maxPoolSize=10) |
| Errors thrown | Re-throws Mongoose connection errors |
| Known flaws | **[P2]** `listenersRegistered` flag is module-level; in test suites that re-import, listeners may double-register on the second `connectDatabase` call if the module cache is cleared. |

#### `closeDatabase()`

| Item | Detail |
|------|--------|
| Side effects | Closes Mongoose connection; falls back to `mongoose.disconnect()` on failure |
| Errors thrown | Re-throws after attempting fallback disconnect |

---

### `src/config/logger.ts`

**Purpose:** Winston logger singleton with console + file transports.

**Exports:** `logger`, `stream` (Morgan-compatible)

**Known flaws:** **[P2]** Writes log files to relative `logs/` path from process CWD — will fail silently (file transport suppressed) if the directory doesn't exist in the deployment environment (Render, Docker).

---

### `src/config/plans.ts`

**Purpose:** Central plan configuration (limits, pricing, feature flags).

**Exports:** `PLAN_CONFIG`, `getPlanInfo(plan)`, `getPlanLimits(plan)`, `PUBLIC_PLANS`

#### `getPlanInfo(plan: UserPlan | string | undefined): PlanInfo`
Returns `PLAN_CONFIG[plan]` or FREE as default. No DB access.

#### `getPlanLimits(plan): PlanLimits`
Delegates to `getPlanInfo`. No DB access.

**Known flaws:** **[P2]** `billingService.ts` (dead-code service) defines a completely different set of plan limits that contradict `PLAN_CONFIG` — two sources of truth.

---

## 3. Middleware

### `src/middleware/auth.ts`

**Purpose:** JWT + API-key authentication middleware; plan and admin guards.

**Key imports:** `jsonwebtoken`, `./config`, `./errorHandler`, `../models/User`, `@ai-validator/shared/types`

**Exports:** `AuthRequest`, `authenticate`, `requirePlan`, `requireAdmin`, `optionalAuth`

#### `authenticate(req, res, next): Promise<void>`

| Item | Detail |
|------|--------|
| DB collections | `users` — `User.findOne` (API key lookup), `User.findById` (JWT lookup) |
| Auth assumptions | API key in `x-api-key` header takes precedence over JWT; JWT must use HS256 |
| Errors thrown | `AppError(401)` for missing/invalid credentials; `AppError(403)` for disabled accounts |
| Side effects | Sets `req.user` and optionally `req.apiKey` |
| Known flaws | **[P1]** Legacy plaintext API keys (`apiKeys[]` field) are still accepted alongside hashed ones — a compromised DB exposes raw keys. **[P1]** `user.lastUsedAt` is never updated on API key use (stale metadata). **[P2]** Token extracted from query-param (`?token=`) — JWTs in URLs appear in server logs and browser history. |

#### `requirePlan(requiredPlans: UserPlan[])`
Returns middleware that blocks if `req.user.plan` is not in the allowed set (403).

#### `requireAdmin(req, res, next): void`
Blocks unless `req.user.role === UserRole.ADMIN` (403).

#### `optionalAuth(req, res, next): void`
Calls `authenticate` if a token/key is present; silently clears auth state on failure rather than returning an error.

**Known flaws:** **[P2]** `optionalAuth` wraps `authenticate` in an immediately-invoked async IIFE — error path calls `next()` without an error argument, so downstream route handlers may receive an unauthenticated request believing auth succeeded.

---

### `src/middleware/errorHandler.ts`

**Purpose:** Global Express error handler; `AppError` class.

**Exports:** `AppError`, `errorHandler`

#### `AppError`
Constructor: `(message, statusCode, code?)`. Sets `isOperational = true`.

#### `errorHandler(err, req, res, next): void`
Logs error; responds with `{ success: false, error: { code, message, details? } }`. Includes stack trace only in `development`.

**Known flaws:** **[P2]** Stack trace included when `NODE_ENV === 'development'` but the response field `details.stack` is not explicitly marked as internal — if someone accidentally deploys with `NODE_ENV=development`, stack traces leak to clients.

---

### `src/middleware/validation.ts`

**Purpose:** Zod-based request body/query/param validation.

**Exports:** `validateRequest(schema)`, `validateQuery(schema)`, `validateParams(schema)`

**Known flaws:** **[P1]** All three functions build a `const errors` array from `ZodError.errors` but never include those field-level errors in the `AppError` passed to `next()` — callers get `"Validation failed"` with no detail about which fields are invalid. Zod errors are silently dropped.

---

### `src/middleware/rateLimit.ts`

**Purpose:** In-memory token-bucket rate limiter (NOT Redis-backed).

**Exports:** `createRateLimiter(options)`, `freeUserRateLimit`, `proUserRateLimit`, `ipRateLimit`, `globalRateLimit`

**Known flaws:** **[P0]** In-memory store — does NOT work in multi-process or multi-instance deployments. All state is per-process; rate limits are bypassed when load-balanced across instances. **[P1]** The `rateLimitStore` Map is shared across all routes; the periodic cleanup is per-call so under very high load the cleanup may lag. **[P2]** `ip:unknown` key (when `req.ip` is missing) groups all such requests together — one anonymous client can exhaust the limit for all others.

---

### `src/middleware/rateLimiter.ts`

**Purpose:** `express-rate-limit`-based dynamic rate limiter with per-plan limits.

**Exports:** `createRateLimiter()`, `createBurstLimiter()`

**Known flaws:** **[P0]** Also in-memory (no Redis store configured) — same multi-instance bypass issue as `rateLimit.ts`. **[P2]** Two separate rate-limiter modules (`rateLimit.ts` and `rateLimiter.ts`) coexist — routes use them inconsistently, creating overlapping or contradictory limits.

---

### `src/middleware/creditCheck.ts`

**Purpose:** Pre-request credit gate. Skips BYOK free users; checks balance > 0 before allowing AI calls.

**Exports:** `checkCreditsMiddleware`; global `Express.Request` augmentation (`isByok`, `estimatedCost`)

#### `checkCreditsMiddleware(req, res, next): Promise<void>`

| DB collections | `model_providers` (BYOK detection via `ModelProvider.exists`), `credits` (balance check) |
|---|---|
| Known flaws | **[P1]** BYOK detection is duplicated here AND in `quotaCheck.ts` — two separate DB lookups per request. **[P1]** `estimatedCost` is set to `{ inputTokens: 0, outputTokens: 0 }` — the middleware does not estimate actual cost, so "pre-flight" credit reservation is essentially a gate on "balance > 0", not on "balance sufficient for this job". Subsequent `deductActual` is fire-and-forget. |

---

### `src/middleware/rateLimiter.ts` _(duplicate entry — see above)_

---

### `src/middleware/quotaCheck.ts`

**Purpose:** Monthly per-plan validation quota enforcement. Consumes one slot per allowed request.

**Exports:** `quotaCheckMiddleware`

#### `quotaCheckMiddleware(req, res, next): Promise<void>`

| DB collections | `model_providers` (BYOK check), `credits` (quota read + increment) |
|---|---|
| Known flaws | **[P1]** On DB error, the middleware calls `next()` (allows request through) — intentional "fail open" design, but this means a DB outage disables quota enforcement entirely. **[P1]** Quota is consumed optimistically before the validation succeeds; failed jobs are refunded via `CreditService.refundQuotaSlot` only when the caller explicitly calls it — several code paths omit the refund. |

---

### `src/middleware/abuseProtection.ts`

**Purpose:** Device fingerprint + IP abuse detection gate.

**Exports:** `abuseProtectionMiddleware`

#### `abuseProtectionMiddleware(req, res, next): Promise<void>`

| DB collections | `device_fingerprints` (read via `AbuseProtectionService`) |
|---|---|
| Known flaws | **[P1]** Calls `AbuseProtectionService.checkAbuse` then `AbuseProtectionService.registerDevice` as two separate operations — TOCTOU race window between check and register allows a device that just hit the limit to sneak through concurrent requests. `checkAndRegisterDevice` (the atomic version) is defined but never used by this middleware. |

---

## 4. Models

### `src/models/User.ts`

**Purpose:** Mongoose schema for user accounts.

**Collections:** `users`

**Key fields:** `email` (unique, lowercase), `password` (bcrypt, 12 rounds), `role` (USER|ADMIN), `plan` (FREE|PRO|TEAM|ENTERPRISE), `status` (active|disabled|deleted), `apiKeys[]` (legacy plaintext), `apiKeyHashes[]` (hashed + metadata), `registeredMachineId` (SHA-256 of hardware ID), `preferences` (privacy, model prefs, style profile, notifications)

**Indexes:** `email` (unique), `status`, `orgId` (sparse), `registeredMachineId` (sparse)

**Exports:** `User` (Mongoose model)

**Methods:**
- `comparePassword(candidatePassword): Promise<boolean>` — bcrypt compare; throws if `password` field not selected
- Pre-save hook: hashes password if modified

**Known flaws:** **[P1]** `apiKeys[]` (legacy plaintext) is still present in schema and still queried in `authenticate` — plaintext keys in DB are a data breach risk. No migration script exists to remove them. **[P2]** `preferences.rules` is `Schema.Types.Mixed` with no validation — arbitrary objects can be stored, including prototype-polluting keys.

---

### `src/models/Validation.ts`

**Collections:** `validations`

**Key fields:** `userId`, `hash`, `validatorVersion`, `mode` (sync|async), `status` (queued|running|succeeded|failed|canceled), `cacheHit`, `linesReviewed`, `expiresAt` (TTL), `summary.issuesBySeverity`

**Indexes:** `userId+startedAt`, `hash+validatorVersion+rulesHash`, `status+startedAt`, TTL on `expiresAt`

**Exports:** `Validation`

**Known flaws:** **[P2]** TTL index is set only for `cacheHit=true` documents (7-day TTL). Non-cache-hit records accumulate indefinitely — no housekeeping for the main validation log.

---

### `src/models/ValidationResult.ts`

**Collections:** `validation_results`

**Key fields:** `validationId`, `issueId` (crypto-unique), `source`, `type`, `severity`, `confidence`, `range`, `suggestedFix`, `metadata` (prototype-pollution guard)

**Indexes:** `validationId+severity`, `source+ruleId`

**Exports:** `ValidationResult`

**Known flaws:** **[P2]** `insertMany` in orchestrator uses `{ ordered: false }` and ignores duplicate key errors — silent data loss if a batch partially fails.

---

### `src/models/Credit.ts`

**Collections:** `credits`

**Key fields:** `userId` (unique), `creditBalance`, `planType`, `totalUsed`, `validationsThisMonth`, `monthAnchor`

**Exports:** `Credit`, `ICredit`, `PlanType`

**Known flaws:** **[P1]** No floor/ceiling constraints on `creditBalance` at the DB level — `deductActual` can drive balance below zero since it uses `$inc` without a conditional guard.

---

### `src/models/Feedback.ts`

**Collections:** `feedbacks`

**Key fields:** `userId`, `validationId`, `issueId`, `accepted`, `rating` (1-5), `comment` (max 1000 chars), `timestamp`

**Exports:** `Feedback`

No known flaws.

---

### `src/models/ModelProvider.ts`

**Collections:** `model_providers`

**Key fields:** `userId`, `provider` (openai|anthropic|google|azure|openrouter|custom), `name`, `apiKey` (plaintext), `defaultModel`, `baseUrl`

**Exports:** `ModelProvider`

**Known flaws:** **[P0]** `apiKey` is stored in plaintext in MongoDB. A DB dump exposes all user API keys. No encryption at rest or key-wrapping is applied.

---

### `src/models/DeviceFingerprint.ts`

**Collections:** `device_fingerprints`

**Key fields:** `userId`, `deviceId` (hashed fingerprint), `ipAddress`, `userAgent`, `isBlocked`, `blockReason`

**Exports:** `DeviceFingerprint`

No known critical flaws beyond the TOCTOU issue noted in `abuseProtection.ts`.

---

### `src/models/PendingPayment.ts`

**Collections:** `pending_payments`

**Key fields:** `userId`, `targetPlan`, `orderTrackingId` (unique), `amount`, `currency`, TTL 24h

**Exports:** `PendingPayment`

**Known flaws:** **[P1]** IPN handler in `routes/plan.ts` checks `paidAt: { $exists: false }` to prevent double-upgrades, but `verify/:orderTrackingId` does NOT have that guard — polling the verify endpoint concurrently can trigger duplicate `User.findByIdAndUpdate` + `CreditService.setPlan` calls.

---

## 5. Routes

### `src/routes/index.ts`

**Purpose:** Mount all routers on Express app with `/api/v1` prefix. Conditionally mounts GitHub PR reviewer when env vars are set.

**Exports:** `setupRoutes(app: Express): void`

**Known flaws:** **[P2]** `autofixRouter` is always mounted (no env-gate). If the Cline bundle is missing, mounting the router itself is fine but the first actual request will throw a module-load error.

---

### `src/routes/auth.ts`

**Purpose:** Authentication endpoints: register, verify-email, login, refresh, me, profile, preferences, bind-machine, API-key generation.

**Key imports:** `jsonwebtoken`, `crypto`, `zod`, `../models/User`, `../services/CreditService`, `../services/EmailService`

**Exports:** default Express Router

#### `POST /register`
- Validates email + password (min 8 chars, max 128).
- Creates user with hashed API key; initialises credits.
- Sends verification email (fire-and-forget).
- **Known flaws:** **[P1]** Verification code generated with `Math.floor(Math.random() * 900000)` — `Math.random()` is NOT cryptographically secure. Should use `crypto.randomInt`. **[P2]** Two API key hashes are created at registration (one at register, one at verify-email) — a user ends up with two valid API keys after verification without knowing it.

#### `POST /verify-email`
- Compares provided code to stored code (string equality, no constant-time).
- On success: issues JWT access + refresh tokens; generates a second API key.
- **Known flaws:** **[P1]** Verification code comparison is plain string equality (`storedCode !== String(code).trim()`), not timing-safe — theoretical timing oracle.

#### `POST /login`
- Verifies password via `comparePassword` (bcrypt, constant-time).
- Optional machine-ID binding (SHA-256 hash).
- Returns JWT access + refresh tokens.
- **Known flaws:** **[P2]** No login rate limiting (brute-force possible); only global IP rate limiter applies. **[P2]** Machine binding bypassed entirely in `development` — if `NODE_ENV` is accidentally set to `development` on staging, binding is skipped.

#### `POST /refresh`
- Verifies refresh token; issues new access token.
- **Known flaws:** **[P1]** Refresh tokens are never invalidated on logout (no blocklist). A stolen refresh token is valid for its full 7-day lifetime.

#### `GET /me`, `PATCH /profile`, `POST /change-password`, `GET /preferences`, `PATCH /preferences/notifications`
Standard CRUD on authenticated user. No critical flaws.

#### `POST /bind-machine`
Links hardware ID to account. Same machine-binding logic as login.

#### `POST /api-key`
Generates new API key; stores hash. Returns plaintext key once.

**Known flaws (route-level):** **[P2]** No limit on number of API keys per user.

---

### `src/routes/validate.ts`

**Purpose:** All validation endpoints: discover, stream, sync, scoped-sync, async, result, batch, code, text, design, stream-session, stream-session-files, stream SSE, stream status, stream cancel.

**Key imports:** orchestrator, queueService, CreditService, ValidationStreamManager, FileDiscoveryService, StreamingService, UserConcurrencyService

#### `POST /discover`
- No auth. Scans workspace filesystem; returns file list + cost estimate.
- **Known flaws:** **[P1]** No authentication required — any caller can trigger filesystem traversal on the server.

#### `POST /stream` (SSE single-file)
- Auth + abuse + quota + credit check.
- Calls `orchestrateValidation` directly; deducts credits in `finally`.
- **Known flaws:** **[P2]** If `result` is `undefined` (orchestration threw), `StreamingService.sendComplete` is never called but `sendError` is — correct. However credit deduction in `finally` uses `result?.stats?.totalTokensUsed ?? 0`, so if the AI ran before the error, tokens are still billed. This is documented as intentional.

#### `POST /sync` (sync validation via queue)
- Auth + abuse + quota + credit check.
- Enqueues job; polls `queueService.getJobStatus` in a tight 200ms loop.
- **Known flaws:** **[P0]** Tight polling loop (`while(true) { await sleep(200) }`) holds the HTTP request open indefinitely — no request timeout. Under load, many concurrent long-running syncs will exhaust the Node.js connection limit and block other requests. **[P1]** `require('crypto').randomUUID()` inside a route handler re-requires on every call (minor perf; acceptable but untidy). **[P2]** `workspaceRoot` for file-reading is hardcoded to `path.resolve(process.cwd(), '..', '..')` — may read wrong files if server CWD changes.

#### `POST /scoped-sync`
- Auth + abuse + quota + credit.
- Reads git status (`execFileAsync('git', ['status', '--porcelain'])`).
- Validates workspace root contains `.git` before exec.
- **Known flaws:** **[P2]** `Promise.all` on potentially many files — no concurrency cap inside `scoped-sync` itself (uses `orchestrateValidation` directly, not the queue). Under many-file requests, concurrent AI calls can exceed provider rate limits.

#### `POST /async`, `GET /result/:jobId`, `POST /batch`
Standard async job submission and polling. `GET /result` checks `jobUserId === req.user.id` (proper IDOR guard).

#### `POST /code`, `POST /text`, `POST /design`
Wrappers that set `fileType` then call `orchestrateValidation` directly.

#### `POST /stream-session`, `POST /stream-session-files`, `GET /stream/:sessionId` (SSE), `GET /stream/:sessionId/status`, `DELETE /stream/:sessionId`
- Stream session management via `ValidationStreamManager`.
- **Known flaws:** **[P1]** `GET /stream/:sessionId/status` and `DELETE /stream/:sessionId` have NO authentication — any caller knowing a session ID can read status or cancel a running session. **[P2]** Session IDs are constructed as `stream_${Date.now()}_${crypto.randomUUID()}` — the timestamp prefix reveals approximate request timing.

---

### `src/routes/admin.ts`

**Purpose:** Admin-only statistics, user management, validation history.

**Auth:** `router.use(authenticate, requireAdmin)` — all routes require ADMIN role.

**Endpoints:** `GET /stats`, `GET /validations/recent`, `GET /validations/:id`, `GET /analytics/usage`, `GET /users`, `PATCH /users/:id/plan`, `DELETE /users/:id`, `PATCH /users/:id/role`

**Known flaws:** **[P2]** `GET /users` returns full user documents (minus password/apiKeyHashes) including `registeredMachineId` hash and `emailVerificationCode` — the latter may still be set for unverified users. **[P2]** No pagination on `GET /analytics/usage` aggregate — can be slow for large data sets with no day limit beyond 90.

---

### `src/routes/feedback.ts`

**Purpose:** Feedback submission and retrieval.

**Endpoints:** `POST /report`, `POST /`, `GET /:issueId`, `GET /`, `GET /stats/summary`

**Known flaws:** **[P2]** `GET /` uses unsanitized `limit`/`offset` from query params cast via `Number()` — no upper bound on `limit` (could fetch huge result sets). **[P2]** `GET /stats/summary` route is registered AFTER `GET /:issueId`; if Express evaluates routes in order, a request to `/stats/summary` will match `/:issueId` with `issueId = "stats"` first, returning 404 instead of the summary. This is a known Express ordering bug.

---

### `src/routes/usage.ts`

**Purpose:** Per-user usage stats, history, credits.

**Endpoints:** `GET /`, `GET /history`, `GET /stats`, `GET /credits`

**Known flaws:** **[P2]** `GET /` uses `require('../config/plans')` inline inside the handler — unnecessary dynamic require on every request. **[P2]** `history` uses `days` query param with no upper bound cap beyond the raw `Number(days)` cast; a caller passing `days=36500` would trigger a 100-year aggregate query.

---

### `src/routes/health.ts`

**Purpose:** Service health check.

**Endpoint:** `GET /`

**Known flaws:** **[P2]** Health check calls `connectDatabase()` which will attempt a new connection if not already connected — calling `/health` rapidly when DB is down will spam connection attempts. Should check `mongoose.connection.readyState` instead.

---

### `src/routes/modelProviders.ts`

**Purpose:** CRUD for user-owned AI provider configurations (BYOK).

**Endpoints:** `POST /models`, `POST /test`, `POST /test-debug`, `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`

**Known flaws:** **[P0]** `POST /test-debug` accepts `apiKey` and `model` from the request body and makes a raw Anthropic API call — this debug endpoint is accessible to any authenticated user and can be used to test arbitrary API keys (key oracle). **[P0]** API keys stored in plaintext (see Model flaw above). **[P2]** `listModelsBestEffort` and `testModelBestEffort` use native `fetch` with no timeout — a slow provider response will hang the Node.js event loop for that request.

---

### `src/routes/plan.ts`

**Purpose:** Plan listing, upgrade initiation (PesaPal), IPN webhook, payment verification, invoices.

**Endpoints:** `GET /list`, `GET /me`, `POST /upgrade`, `GET /ipn`, `GET /verify/:orderTrackingId`, `GET /invoices`

**Known flaws:** **[P1]** `GET /ipn` is unauthenticated and processes arbitrary `orderTrackingId` values — no HMAC/signature verification of the PesaPal IPN payload. A spoofed IPN with a valid `orderTrackingId` and a forged `COMPLETED` status would upgrade a user's plan for free. PesaPal IPN should be verified against a known sender IP or signed payload. **[P1]** Race condition in `/verify`: if called twice concurrently before `paidAt` is set, two plan upgrades execute. **[P2]** `PLAN_PRICES` only includes `PRO` — any new paid plan added to `UserPlan` will silently return "Plan transition not supported" without a code change here.

---

### `src/routes/agent.ts`

**Purpose:** AI router for CLI chatbot — converts natural language to a validation scope (file/files/project/git-changed/none).

**Endpoint:** `POST /plan`

**Known flaws:** **[P2]** `parsePlan` uses `JSON.parse` inside a `try/catch` not shown in the route handler — a malformed AI response will throw and propagate as a 500. **[P2]** `candidateFiles` is capped at 300 in the system prompt but the raw array from `req.body` is also only sliced to 300 before joining — very large file lists still enter the system prompt as a huge string.

---

## 6. Orchestrator

### `src/orchestrator/index.ts`

**Purpose:** Core validation orchestration. Redacts PII, checks disk cache, selects validators, runs sliced/partial/full validation, merges results, runs reasoning layer, writes cache, logs to DB.

**Key imports:** validator SDK, shared utils, `./merger`, `./runner`, `../services/DiskCache`, `../services/CreditService`, `../models/Validation`, `../models/ValidationResult`, `../models/ModelProvider`, `../reasoner`

**Exports:** `orchestrateValidation(options): Promise<ValidationResult>`, `enhancedOrchestrator` (singleton EventEmitter), `validationOrchestrator` (alias)

#### `orchestrateValidation(options: OrchestrationOptions): Promise<ValidationResult>`

| Item | Detail |
|------|--------|
| DB collections | `model_providers` (BYOK API key lookup), `validations` (write), `validation_results` (write) |
| External APIs | AI provider (via validator plugins) |
| Auth assumptions | Caller must pass a valid `userId` and `userPlan` |
| Side effects | Writes to DiskCache; inserts `Validation` + `ValidationResult` documents; emits `autoValidation:complete` events |
| Errors thrown | Re-throws orchestration errors; DB logging failures are swallowed (non-fatal) |
| Known flaws | **[P1]** `workspaceRoot` is hardcoded to `path.resolve(process.cwd(), '..', '..')` — wrong in any deployment that doesn't run from `apps/api/`. **[P1]** `logValidation` uses `require('mongoose')` inline to check connection state — circular require risk in some bundlers. **[P2]** Cache key `CACHE_VERSION = 'v1'` is a hardcoded string that must be manually bumped when validators or AI models change — no automatic invalidation. **[P2]** `buildTruthPack` reads local import files from disk — if `workspaceRoot` is wrong, truth-pack construction silently fails and returns an empty object. |

#### `sliceFileByLines(content, fileName?): FileSlice[]`
Splits files >1100 lines into 1050-line slices with 50-line overlap. Guards against infinite loops.

#### `buildVillaAiInput(workspaceRoot, options, redactedContent): Promise<{content, mode}>`
Constructs the AI prompt with structural summary, truth pack, and optional partial-validation markers.

#### `EnhancedOrchestrator` (class, extends EventEmitter)
- Manages auto-validation mode (file watcher), debounced re-validation chains, and in-memory rate limiting.
- **Known flaws:** **[P2]** In-memory rate limit counters in `requestCounts` Map are per-process and not shared across instances.

---

### `src/orchestrator/runner.ts`

**Purpose:** Runs validator instances (local + AI) with optional layered mode and concurrency control.

**Exports:** `runValidators(validators, input, context, options): Promise<ValidatorResult[]>`

#### `runValidators`
- Splits validators into local (no-network) and remote (network).
- Local run first; then remote (max 3 concurrent).
- Supports `layeredMode` (3-layer) and `priorityMode`.
- **Known flaws:** **[P2]** Layer 3 AI validators only run for non-free plans (`options.userPlan !== 'free'`) — but this check is inside `runLayeredValidation` only; the standard `runValidators` path sends AI validators regardless of plan.

#### `runLayeredValidation`
Runs local validators (layer 1), skips layer 2 (not implemented), conditionally runs AI validators (layer 3) for non-free plans. Attaches workspace graph context to AI calls.

#### `runBatch` / `runSingleValidator`
Worker-pool pattern. Catches and wraps validator errors into empty-issue results.

---

### `src/orchestrator/merger.ts`

**Purpose:** Merge issues from multiple validator results with consensus filtering and confidence boosting.

**Exports:** `mergeResults(results: ValidatorResult[]): Issue[]`

#### `mergeResults`
- Groups issues by `location+semanticSignature` key (±5 lines).
- Requires ≥2 AI validators to agree for consensus (if 2+ AI validators ran with real token usage).
- Boosts confidence for consensus issues.
- **Known flaws:** **[P2]** The "same location" grouping uses `Math.floor(startLine / 5)` — issues 4 lines apart in different 5-line buckets are never merged even if they describe the same bug. **[P2]** `mergeNearbyIssues` and `createCompositeIssue` helper functions are defined but never called from `mergeResults` — dead code.

---

## 7. Validators

### `src/validators/index.ts`

**Purpose:** Load validator plugins from `packages/validators/code/`; register with PluginRegistry.

**Exports:** `loadValidators(): Promise<void>`, `getValidatorRegistry(): PluginRegistry`, `getValidatorInstances(): Promise<Validator[]>`

**Known flaws:** **[P2]** `getValidatorInstances` allowlist only permits Claude validators by ID/name — all other validators (ESLint, TypeScript, dependency-cruiser) are silently skipped in "AI-only mode". This contradicts runner.ts which splits into local/remote and runs both.

---

### `src/validators/manager.ts`

**Purpose:** Singleton that holds initialized validator instances.

**Exports:** `validatorManager` singleton

**Known flaws:** **[P1]** `getValidators()` throws `Error` if called before `initialize()` — startup race if a request arrives before the async validator init completes. Server starts accepting traffic (port binds first) before validators are ready.

---

## 8. Reasoner

### `src/reasoner/index.ts`
Re-exports from `normalizationService` and `aiReasoningService`.

### `src/reasoner/normalizationService.ts`

**Purpose:** Build program graphs (TypeScript AST-based), slices for AI context, semantic function slices.

**Key imports:** `typescript`, `@ai-validator/shared/types`

**Exports:** `NormalizationService` class with `buildProgramGraphSummary`, `buildProgramGraphSlicesForIssues`, `buildSemanticSlices`, `normalizeAndBuildGraph`, `buildProgramGraphFromContent`

**Known flaws:** **[P2]** `buildProgramGraphSlicesForIssues` caps results at 5 slices with 20 nodes each — fine for token economy but may miss issues in deeply nested or large files.

---

### `src/reasoner/aiReasoningService.ts`

**Purpose:** "Judge" layer — simulated AI reasoning over normalized issues.

**Exports:** `CuratedAction`, `AIReasoningService` class

**Known flaws:** **[P1]** `simulateAIJudgement` is a hardcoded stub — it does NOT call any real AI model. The AI reasoning layer produces mock output. This is labelled "MVP" but has been left in place as production code.

---

## 9. Services

### `src/services/CreditService.ts`

**Purpose:** Credit accounting: init, check, deduct, quota management, plan upgrades.

**Collections:** `credits`, `users`

**Exports:** `CreditService` (static class), `CreditCheckResult`, `QuotaCheckResult`, `UsageLog`

#### `CreditService.initializeUser(userId, plan): Promise<ICredit>`
Upsert with `$setOnInsert` — idempotent.

#### `CreditService.setPlan(userId, plan): Promise<ICredit | null>`
Sets plan; tops up balance to plan allotment if higher; resets monthly counter. Upserts.

#### `CreditService.checkAndConsumeQuota(userId, plan): Promise<QuotaCheckResult>`
Atomic: checks+increments `validationsThisMonth` with `$lt` guard. Resets counter at month boundary.

#### `CreditService.reserveAndDeduct(userId, inputTokens, outputTokens)`
Atomic `findOneAndUpdate` with `creditBalance >= cost` guard. Handles user creation race condition.

#### `CreditService.deductActual(userId, tokensUsed): Promise<void>`
Fire-and-forget deduction after AI call. Uses `$inc` without floor guard.

#### `CreditService.hasCredits(userId): Promise<{allowed, balance}>`
Balance > 0 check (not a reservation).

**Known flaws:** **[P1]** `deductActual` uses `$inc { creditBalance: -tokensUsed }` without a `creditBalance >= tokensUsed` guard — concurrent calls can drive balance below zero. **[P1]** `checkCredits` (deprecated) and `reserveAndDeduct` coexist — callers inconsistently use both paths. **[P2]** `TOKENS_PER_CREDIT = 2000` is a magic constant; changing it would retroactively affect display of historical balances.

---

### `src/services/QueueService.ts`

**Purpose:** Thin wrapper around Agenda.js for job queue (enqueue, status, result, cleanup).

**Collections:** `agendaJobs` (Agenda's own collection)

**Exports:** `QueueService`, `queueService` singleton, `AIJobData`, `AIJobResult`

#### `addJob(data): Promise<any>`
Creates and saves Agenda job; strips `apiKey` before persist; sets `nextRunAt = new Date()` for immediate pickup.

#### `getJobStatus(jobId): Promise<string | null>`
Queries by `data.requestId`; infers status from Agenda job state flags.

**Known flaws:** **[P1]** `getJobStatus` returns `'waiting'` for jobs that have `nextRunAt` set but have not started — no explicit `'queued'` state distinction. Polling code in `validate.ts /sync` loops on any non-`completed`/`failed` status indefinitely. **[P2]** `cleanup()` deletes jobs older than 24h — completed job results are lost, preventing late-polling clients from retrieving results.

---

### `src/services/ValidationCache.ts`

**Purpose:** In-memory LRU-like cache (max 1000 entries, 1h TTL).

**Exports:** `ValidationCache` (static class)

**Known flaws:** **[P0]** Purely in-memory — cache is per-process and lost on restart. Under multi-instance deployment, every instance has its own cache; cache-hit rates are near-zero and token spend is not reduced as intended. **[P2]** Eviction policy is insertion-order FIFO (not LRU) — hot recent entries may be evicted before cold old ones.

---

### `src/services/DiskCache.ts`

**Purpose:** File-system cache shared between API and worker processes. Shard-based (2-char prefix directories).

**Exports:** `DiskCache` object with `init`, `get`, `set`, `delete`, `clear`, `getCacheDir`

**Known flaws:** **[P2]** Cache files are plain JSON on disk — no encryption. Cached validation results (code snippets + findings) are readable by any OS user with filesystem access. **[P2]** `DiskCache.clear()` deletes the entire cache directory recursively — no scoped invalidation by user or version.

---

### `src/services/AbuseProtectionService.ts`

**Purpose:** Device fingerprinting, IP multi-account detection, device blocking.

**Collections:** `device_fingerprints`

**Exports:** `AbuseProtectionService` (static class), `FingerprintData`, `AbuseCheckResult`

#### `checkAbuse(data): Promise<AbuseCheckResult>`
Checks blocked device; checks IP for >3 accounts in 24h; checks per-user device limit (5).

#### `registerDevice(data): Promise<void>`
Upserts device fingerprint (non-atomic, separate from `checkAbuse`).

#### `checkAndRegisterDevice(data): Promise<{allowed, reason?}>`
Atomic check+register — but this method is NOT used by `abuseProtectionMiddleware`.

**Known flaws:** **[P1]** `abuseProtectionMiddleware` calls `checkAbuse` then `registerDevice` separately (TOCTOU) instead of using `checkAndRegisterDevice`. **[P2]** IP-based multi-account check uses `distinct('userId', { ipAddress, createdAt... })` — IPv6 CGNAT addresses represent millions of users; legitimate users behind shared corporate NAT may be blocked. **[P2]** `generateFingerprint` includes `userId` in the hash — changing userId format would invalidate all existing device associations.

---

### `src/services/StreamingService.ts`

**Purpose:** SSE helper (setup headers, send chunks/tokens/errors/completion).

**Exports:** `StreamingService` (static class), `StreamChunk`

**Known flaws:** **[P2]** `streamAIResponse` simulates streaming by splitting a pre-completed response into 10-char chunks with 50ms delay — not real server-sent AI streaming (SSE from the AI provider). Latency is artificially inflated.

---

### `src/services/ValidationStreamManager.ts`

**Purpose:** Multi-file streaming validation session manager. Manages sessions (create, start, cancel, cleanup), per-user concurrency, SSE event emission.

**Collections:** none directly (calls `orchestrateValidation` which touches DB)

**Exports:** `ValidationStreamManager` singleton, `validationStreamManager`, type interfaces

**Key methods:**
- `createSession(userId, workspaceRoot, files, userPlan, options, isByok): StreamSession`
- `startStream(sessionId, onEvent, options): Promise<void>` — processes files in batches with `ConcurrencyLimiter`
- `cancelStream(sessionId): boolean`
- `cleanupSession(sessionId): boolean`

**Known flaws:** **[P1]** Max sessions = 100 (in-memory). Under sustained load with many concurrent users, new session creation is blocked with a plain `Error` (no 503 response, raw exception). **[P1]** Session IDs are not scoped to `userId` — a user who guesses another user's session ID can cancel or read their stream results via the `/stream/:sessionId/status` endpoint (which has no auth). **[P2]** `ConcurrencyLimiter` is a global singleton with limit=10 across all users; per-user limit is enforced within the limiter but a busy user can monopolise all 10 slots.

---

### `src/services/UserConcurrencyService.ts`

**Purpose:** MongoDB-backed distributed concurrency lease system for per-user job limits.

**Collections:** `user_concurrency_leases`, `agendaJobs`

**Exports:** `userConcurrencyService`, `INFLIGHT_LIMITS`, `BYOK_INFLIGHT_LIMIT`, etc.

#### `acquireSlot(userId, isByok, userPlan): Promise<{acquired, leaseId?}>`
Insert-then-count pattern to close TOCTOU gap. Rolls back if over limit.

#### `releaseSlot(userId, leaseId): Promise<void>`
Deletes lease document. Best-effort (TTL covers misses).

#### `canEnqueue(userId, isByok, userPlan): Promise<boolean>`
Counts unfinished Agenda jobs for user.

**Known flaws:** **[P2]** `acquireSlot` opens a separate MongoDB connection (`new MongoClient`) independent of Mongoose — two connection pools to the same DB. Under high load, this doubles the connection count. **[P2]** `canEnqueue` counts documents in `agendaJobs` directly — if Agenda's schema changes, this query silently breaks.

---

### `src/services/FileDiscoveryService.ts`

**Purpose:** Recursive workspace filesystem scan with language detection, entry-point detection, cost estimation.

**Exports:** `FileDiscoveryService`, `fileDiscoveryService` singleton, `DiscoveredFile`, `DiscoveryResult`

#### `discover(workspaceRoot, options): Promise<DiscoveryResult>`
- Excludes hundreds of known non-code patterns (node_modules, lock files, binaries, etc.)
- Detects 20 languages by extension.
- Estimates AI cost by model pricing table.

**Known flaws:** **[P2]** `shouldExclude` regex patterns are rebuilt on every file check using `new RegExp` (no caching) — O(n × m) where n=files, m=patterns. For 5000-file workspaces this creates ~1M regex compilations per scan. **[P2]** `maxFiles` config is passed by reference in the `scanDirectory` config object but `config.currentCount` is mutated during recursion — not thread-safe if multiple scans run concurrently.

---

### `src/services/WorkspaceGraphManager.ts`

**Purpose:** In-memory TypeScript AST-based workspace graph (nodes: file, function, class, variable, import; edges: contains, calls, imports, etc.).

**Exports:** `WorkspaceGraphManager`, `getWorkspaceGraphManager(workspaceRoot)`, `resetWorkspaceGraphManager()`

**Known flaws:** **[P1]** `globalWorkspaceGraphManager` is a process-level singleton keyed only on first `workspaceRoot` call — subsequent calls with different roots silently return the wrong graph. **[P2]** `getAffectedSubgraph` uses string `includes` for path matching (`importedPath.includes(normalizedPath)`) which produces false positives for paths that are substrings of each other (e.g. `/foo/bar` matches `/foo/bar-extra`).

---

### `src/services/TokenOptimizer.ts`

**Purpose:** Token estimation and input optimization (comment/whitespace stripping, truncation).

**Exports:** `TokenOptimizer` (static class), `OptimizationOptions`

**Known flaws:** **[P2]** `estimateTokens` is a rough heuristic (word-split + long-word multiplier) — differs significantly from actual BPE tokenization. Estimates can be off by 30-50% for code with dense identifiers.

---

### `src/services/ChunkManager.ts`

**Purpose:** Split validator slices into chunks and track chunk processing progress.

**Exports:** `ChunkManager` class

**Known flaws:** **[P2]** `ChunkManager` is instantiated and managed per-session but not currently wired into any active validation path (chunked mode is disabled in runner.ts). This is dead code in the current codebase.

---

### `src/services/analyticsService.ts`

**Purpose:** In-memory analytics aggregation service.

**Exports:** `AnalyticsService`, `analyticsService` singleton

**Known flaws:** **[P1]** All analytics data is stored in an in-process `Map` — lost on restart, not shared across instances, unbounded growth. `recordValidation` is never called from production code paths — this service is effectively dead code. **[P2]** `getTopRecurringIssues` has variable shadowing: inner loop `for (const [key, ...] of issueMap)` shadows the outer loop's `key` variable.

---

### `src/services/billingService.ts`

**Purpose:** In-memory billing/subscription stub.

**Exports:** `BillingService`, `billingService` singleton

**Known flaws:** **[P1]** Entire service is a stub with hardcoded plan limits that contradict `config/plans.ts`. `processPayment` always returns `true`. Never called from any route. Dead code.

---

### `src/services/changeAnalyzer.ts`

**Purpose:** Stub for file change analysis.

**Exports:** `ChangeAnalyzer` class

**Known flaws:** **[P2]** `analyze` reads the file and immediately returns `{ isMeaningful: true, changeType: 'unknown' }` with a placeholder comment. Dead code.

---

### `src/services/fileWatcher.ts`

**Purpose:** Chokidar-based file watcher with debouncing and workspace graph updates.

**Exports:** `FileWatcherService`, `fileWatcher` singleton, `FileChangeEvent`, `WatcherConfig`

**Known flaws:** **[P2]** `handleFileChange` reads full file content (`fs.readFile`) and calls `workspaceGraphManager.updateFile` on every change event — no debounce for the graph update (only for emitting `fileChange`). Rapid saves trigger repeated full-AST parses. **[P2]** `getWorkspaceGraphManager(process.cwd())` uses `process.cwd()` as the workspace root — incorrect when the server is started from a different directory.

---

### `src/services/EmailService.ts`

**Purpose:** Nodemailer-based email sender for verification codes and issue reports.

**Exports:** `EmailService` (static class)

**Known flaws:** **[P2]** SMTP credentials are read directly from `process.env` at module load (not from `config`) — inconsistent with the rest of the config pattern. If `SMTP_HOST` is unset, Nodemailer silently creates a transporter that fails only on `sendMail`. **[P2]** No retry logic for failed sends.

---

### `src/services/PesaPalService.ts`

**Purpose:** PesaPal payment gateway integration (token, IPN registration, order submission, status check).

**Exports:** `PesaPalService` (static class)

**Known flaws:** **[P1]** `ipnCache` persists the IPN ID for the lifetime of the process — if the IPN URL changes or the token expires, the cached `ipnId` may be stale. The only invalidation is a process restart. **[P1]** `pesapalFetch` has no timeout — a hanging PesaPal API call will block Node.js indefinitely. **[P2]** Token cached for 4 minutes but PesaPal tokens expire in 5 — minor window where a cached token may be expired. No retry on token expiry during a request.

---

### `src/services/index.ts`

Re-exports: `fileWatcher`, `fileDiscoveryService`, `validationStreamManager`, `CreditService`, `AbuseProtectionService`, `ValidationCache`, `TokenOptimizer`, `StreamingService`, `queueService`, `userConcurrencyService`.

---

## 10. WebSocket

### `src/websocket/index.ts`

**Purpose:** Socket.IO handler setup with JWT authentication middleware, job subscription rooms.

**Exports:** `setupSocketHandlers(io)`, `emitToUser(io, userId, event, data)`, `emitToJob(io, jobId, event, data)`

**Known flaws:** **[P1]** Socket API-key auth (`else` branch) does NOT look up the user in the DB — it constructs a synthetic `userId = 'apikey_user_${apiKey.slice(0,8)}'` and assigns `plan = 'free'`. This means API-key authenticated WebSocket connections are always treated as free-plan regardless of the actual user's plan. **[P2]** `emitToUser` and `emitToJob` are exported but never called from any route handler — WebSocket notifications for job completion are not wired up.

---

## 11. Utils

### `src/utils/crypto.ts`

**Purpose:** API key hashing (HMAC-SHA256), verification (timing-safe), and generation.

**Exports:** `hashApiKey(apiKey): string`, `verifyApiKey(apiKey, hash): boolean`, `generateApiKey(): string`

**Known flaws:** **[P1]** `API_KEY_HASH_SECRET` falls back to `process.env.JWT_SECRET` and then to a hardcoded default — if `API_KEY_HASH_SECRET` is unset and `JWT_SECRET` changes (e.g. key rotation), all existing hashed API keys become invalid. **[P2]** `generateApiKey` prepends a `Date.now()` timestamp — key creation time is recoverable from the key itself (minor info leak).

---

## 12. Integrations — Autofix

### `src/integrations/autofix/index.ts`

Re-exports `autofixRouter`, `getClineController`, `setWorkspace`, and type exports.

---

### `src/integrations/autofix/router.ts`

**Purpose:** REST endpoints to start/inspect/accept/reject Cline-powered AI fix tasks.

**Endpoints:** `POST /` (start), `GET /:taskId/status`, `GET /:taskId/diff`, `GET /:taskId/snapshot`, `POST /:taskId/accept`, `POST /:taskId/reject`

**Known flaws:** **[P0]** `POST /` has no path-traversal check on `issue.file` before constructing `absoluteFile = path.join(resolvedRoot, issueFilePath)`. A crafted `issue.file = "../../etc/passwd"` would read an arbitrary file on the server. `normalizePath` strips leading `/` and `./` but does NOT strip `../`. **[P0]** `POST /:taskId/reject` accepts `workspaceRoot` from the request body and uses it to write to `path.join(workspaceRoot, filePath)` — arbitrary file write vulnerability. **[P1]** `GET /:taskId/diff` uses `require('path').resolve(__dirname, ...)` to load the `diff` npm package from inside the `cline-main` tree — tightly couples this router to the directory layout of an external cloned repo. **[P1]** Snapshots are persisted to `os.tmpdir()` as a JSON file — not scoped to user, so any user who knows a `snapshotKey` (workspaceId::taskId::filePath) can read another user's pre-fix file content via `/snapshot`. **[P2]** `getClineController` is a singleton — only one Cline task can run at a time globally; concurrent autofix requests queue/collide on a single controller.

---

### `src/integrations/autofix/cline-engine.ts`

**Purpose:** Boot the pre-compiled Cline controller bundle. Singleton boot with queued callbacks.

**Exports:** `getClineController(): Promise<any>`, `setWorkspace(absolutePath): void`

**Known flaws:** **[P1]** `PLATFORM_API_KEY` and `PLATFORM_MODEL` env vars are seeded into Cline's state manager at boot — changing these env vars requires a process restart. **[P2]** `_booting` flag is never reset on failure — if the bundle fails to load, subsequent calls will hang indefinitely on `_bootCallbacks` that will never be resolved.

---

### `src/integrations/autofix/snapshot-store.ts`

**Purpose:** In-memory + file-backed snapshot store (`/tmp/villa-autofix-snapshots.json`).

**Exports:** `makeKey`, `getSnapshot`, `setSnapshot`, `deleteSnapshot`, `hasSnapshot`

**Known flaws:** **[P1]** Snapshot file at `os.tmpdir()/villa-autofix-snapshots.json` is world-readable on most Linux systems. Contains original file content (possibly with secrets) accessible to any OS user on the host. **[P2]** No TTL or eviction — snapshot file grows without bound for long-running servers.

---

### `src/integrations/autofix/types.ts`

Type definitions only. No logic flaws.

---

## 13. Integrations — GitHub PR Review

### `src/integrations/github-pr-review/index.ts`

**Purpose:** Factory: validates config, wires webhook router + review pipeline. Returns `GitHubPRReviewer` object.

**Exports:** `createGitHubPRReviewer(cfg)`, type re-exports

No logic flaws beyond config validation.

---

### `src/integrations/github-pr-review/webhook-router.ts`

**Purpose:** Express router for GitHub webhook. Verifies HMAC, acks fast, enqueues review jobs to in-process FIFO queue.

**Known flaws:** **[P2]** In-process FIFO queue — in multi-instance deployments, webhooks delivered to different instances each process their own queue. Use BullMQ for production multi-instance.

---

### `src/integrations/github-pr-review/pr-review-pipeline.ts`

**Purpose:** Full PR review: authenticate as GitHub App, list changed files, fetch content, call `validate()`, post inline comments + check run.

**Known flaws:** **[P2]** No retry logic on GitHub API calls (rate limits or transient errors cause the entire review to fail silently).

---

### `src/integrations/github-pr-review/github-client.ts`, `github-app-auth.ts`, `diff-extractor.ts`, `review-formatter.ts`, `webhook-verify.ts`, `types.ts`

Infrastructure files. No critical logic flaws observed beyond general absence of timeouts on GitHub API HTTP calls.

---

### `src/integrations/pr-validate-bridge.ts`

**Purpose:** Adapts `orchestrateValidation` output to `PRReviewFinding[]` format for the GitHub PR reviewer.

**Exports:** `prValidateBridge: ValidateFn`

**Known flaws:** **[P2]** Uses `userId: 'github-pr-reviewer'` (a synthetic non-DB user ID) — this bypasses credit checks because the user doesn't exist in the credits collection, but quota check middleware is not applied here either (the webhook route is not behind quota middleware).

---

### `src/integrations/pr-finding-mapper.ts`

**Purpose:** Pure transform from `Issue[]` + diff changed-lines to `PRReviewFinding[]`. Handles indentation restoration and suggestion applicability.

**Exports:** `mapIssuesToFindings`, `severityMap`, `sliceLines`, `normalizeLine`, `leadingWs`, `reindentBlock`

No known critical flaws.

---

### `src/integrations/suggestion-proof.ts`

**Purpose:** Standalone proof/test harness for the PR suggestion pipeline. Not imported by any production code.

**Exports:** none (script only)

---

## 14. Scripts

### `src/scripts/create-admin.ts`
One-shot script: creates/upgrades a user to ADMIN+ENTERPRISE. Hardcoded `ADMIN_CONFIG` with default email/password.

**Known flaws:** **[P1]** Default admin password `AdminPass123!` is committed in source — must be changed before deployment. If overlooked, the admin account is accessible with a publicly-known password.

---

### `src/scripts/upgrade-plan.ts`
One-shot script: upgrades a specific user to PRO, either via a hardcoded `ORDER_TRACKING_ID` or by finding the first free-plan user.

**Known flaws:** **[P1]** Hardcoded `TARGET_EMAIL` (`jomodes777@gmail.com`) and `ORDER_TRACKING_ID` are committed in source — this is a production ops script that should use CLI arguments, not hardcoded values.

---

### `src/scripts/reset-credits.ts`
One-shot script: resets credits for a hardcoded email address.

**Known flaws:** **[P1]** Same issue — `TARGET_EMAIL` hardcoded. Should be CLI-parameterised.

---

## 15. Known Flaws Summary

### P0 — Critical Blockers

| # | File | Finding |
|---|------|---------|
| P0-1 | `routes/validate.ts` `/sync` | Infinite polling loop holds HTTP connection open indefinitely; no timeout |
| P0-2 | `integrations/autofix/router.ts` `POST /` | Path traversal: `issue.file = "../../etc/passwd"` reads arbitrary server files |
| P0-3 | `integrations/autofix/router.ts` `POST /:taskId/reject` | Arbitrary file write: `workspaceRoot` from request body used in `path.join` + `writeFileSync` |
| P0-4 | `models/ModelProvider.ts` | User API keys stored in plaintext in MongoDB |
| P0-5 | `routes/modelProviders.ts` `/test-debug` | Debug endpoint allows any authenticated user to test arbitrary API keys (key oracle) |
| P0-6 | `services/ValidationCache.ts` | In-memory only — zero shared state in multi-instance deployment; all cache misses |
| P0-7 | `middleware/rateLimit.ts` + `rateLimiter.ts` | Both rate limiters are in-memory only — bypassed in multi-instance deployments |

### P1 — Fix Before Launch

| # | File | Finding |
|---|------|---------|
| P1-1 | `middleware/auth.ts` | Legacy plaintext `apiKeys[]` array still accepted; DB breach exposes raw keys |
| P1-2 | `routes/auth.ts` `/register` | Verification code uses `Math.random()` (not cryptographically secure) |
| P1-3 | `routes/auth.ts` `/refresh` | Refresh tokens are never invalidated; stolen tokens valid for full 7-day TTL |
| P1-4 | `routes/plan.ts` `/ipn` | PesaPal IPN has no signature verification; spoofed IPN can upgrade any user for free |
| P1-5 | `integrations/autofix/snapshot-store.ts` | Snapshot file in `/tmp` is world-readable; contains user source code |
| P1-6 | `validators/manager.ts` | `getValidators()` throws if called before async init completes; server accepts traffic before validators are ready |
| P1-7 | `services/CreditService.ts` `deductActual` | No floor guard on `creditBalance`; concurrent deductions drive balance below zero |
| P1-8 | `reasoner/aiReasoningService.ts` | AI reasoning layer is a hardcoded stub — not calling any real model |
| P1-9 | `scripts/create-admin.ts` | Default admin password `AdminPass123!` hardcoded in source |
| P1-10 | `scripts/upgrade-plan.ts` + `reset-credits.ts` | Production email addresses hardcoded in ops scripts |
| P1-11 | `services/analyticsService.ts` | Analytics service is dead code; data lost on restart; never called from production paths |
| P1-12 | `services/billingService.ts` | Billing service is dead code with contradictory plan limits |
| P1-13 | `middleware/abuseProtection.ts` | Uses separate check+register (TOCTOU) instead of atomic `checkAndRegisterDevice` |
| P1-14 | `websocket/index.ts` | API-key WebSocket auth always assigns `plan = 'free'` regardless of actual user plan |

### P2 — Tech Debt

| # | File | Finding |
|---|------|---------|
| P2-1 | `middleware/validation.ts` | Zod field errors silently dropped from error response |
| P2-2 | `routes/feedback.ts` | Route ordering: `/stats/summary` matched by `/:issueId` first |
| P2-3 | `routes/validate.ts` `/stream/:sessionId/status` + `DELETE` | No authentication on stream status/cancel endpoints |
| P2-4 | `orchestrator/index.ts` | `workspaceRoot` hardcoded to `process.cwd()/../..`; wrong in non-standard deployments |
| P2-5 | `services/WorkspaceGraphManager.ts` | Singleton keyed only on first `workspaceRoot`; wrong graph returned for different roots |
| P2-6 | `services/FileDiscoveryService.ts` | `shouldExclude` rebuilds RegExp on every file check (O(n×m) regex compilations) |
| P2-7 | `orchestrator/merger.ts` | `mergeNearbyIssues` and `createCompositeIssue` are defined but never called |
| P2-8 | `config/index.ts` | Missing `MONGODB_URI` in production only warns; server starts with localhost fallback |
| P2-9 | `services/PesaPalService.ts` | `pesapalFetch` has no timeout; hanging call blocks Node.js event loop |
| P2-10 | `utils/crypto.ts` | `API_KEY_HASH_SECRET` falls back to `JWT_SECRET`; key rotation invalidates all API keys |
| P2-11 | `services/ChunkManager.ts` | Entire ChunkManager is dead code (chunked mode disabled in runner) |
| P2-12 | `services/changeAnalyzer.ts` | `ChangeAnalyzer` is a stub; always returns `isMeaningful: true` |
| P2-13 | `integrations/autofix/cline-engine.ts` | `_booting` flag never reset on failure; subsequent calls hang indefinitely |
