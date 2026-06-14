# Phase 3 — Authentication & Authorization Discovery

**Date:** 2026-06-12  
**Analyst:** Security Architect (automated scan)  
**Scope:** `apps/api/src/`, `apps/dashboard/src/`, `extensions/vscode/src/`

---

## 1. Authentication Mechanism

The API uses **stateless JWT-based authentication** with two token types:

| Token | Default Expiry | Config Key | Stored Where |
|-------|---------------|------------|--------------|
| Access Token | `30m` (env: `JWT_EXPIRY`) | `config.auth.jwtExpiry` | Client memory / VSCode SecretStorage |
| Refresh Token | `7d` (env: `REFRESH_EXPIRY`) | `config.auth.refreshExpiry` | Client memory / VSCode SecretStorage |

A secondary credential path accepts **API keys** via `x-api-key` header.

### Step-by-step token verification flow (`apps/api/src/middleware/auth.ts`)

```
Request arrives
  |
  +-- Has x-api-key header?
  |     YES → hashApiKey(rawKey) → User.findOne({ $or: [legacy plaintext, hashed] })
  |               found + active → req.user populated → next()
  |               not found      → 401 INVALID_API_KEY
  |
  +-- Has Authorization: Bearer <token> OR cookie.accessToken OR ?token= query param?
  |     NO  → 401 AUTH_REQUIRED
  |     YES → jwt.verify(token, config.auth.jwtSecret, { algorithms: ['HS256'] })
  |               → User.findById(decoded.sub)  [DB round-trip on every request]
  |               → check status !== 'disabled' / 'deleted'
  |               → populate req.user
  |               → next()
  |     JWT error → 401 INVALID_TOKEN (no stack leak in response)
```

The `optionalAuth` middleware wraps the above flow but silently eats auth failures, leaving `req.user` undefined for public endpoints.

---

## 2. Token Creation

### Where tokens are signed (`apps/api/src/routes/auth.ts`)

Three code sites sign tokens: `/verify-email`, `/login`, and `/refresh`.

**Access Token claims:**
```json
{ "sub": "<userId>", "email": "<email>", "plan": "<plan>", "role": "<role>" }
```
Expiry: `config.auth.jwtExpiry` (default `"30m"`).

**Refresh Token claims:**
```json
{ "sub": "<userId>", "type": "refresh" }
```
Expiry: `config.auth.refreshExpiry` (default `"7d"`).

**Secret source** (`apps/api/src/config/index.ts:47-53`):
```typescript
jwtSecret: (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  return secret || 'development-only-default-secret-min-32-chars-long';
})()
```
In development the hardcoded default `'development-only-default-secret-min-32-chars-long'` is used if `JWT_SECRET` is not set.

**Algorithm:** `HS256` (explicitly whitelisted in `ALLOWED_ALGORITHMS`).

---

## 3. Token Verification

| Location | How it verifies |
|----------|----------------|
| `middleware/auth.ts:97` | `jwt.verify(token, config.auth.jwtSecret, { algorithms: ['HS256'] })` — algorithm whitelist prevents `alg:none` attack |
| `routes/auth.ts:314` (refresh endpoint) | `verify(refreshToken, jwtSecret)` — then checks `decoded.type === 'refresh'` |
| `websocket/index.ts:27` | `jwt.verify(token, config.auth.jwtSecret, { algorithms: ['HS256'] })` |

The `middleware/auth.ts` authenticate middleware performs a **live DB lookup** on every authenticated request (`User.findById(decoded.sub)`) to check account status. This prevents disabled accounts from using unexpired tokens, at the cost of one DB read per request.

---

## 4. User Model Auth Fields (`apps/api/src/models/User.ts`)

| Field | Type | Purpose |
|-------|------|---------|
| `password` | `String` (bcrypt hash) | Stored hashed; excluded from `toJSON()` transform |
| `role` | `String` enum `UserRole` | Default `UserRole.USER`; drives `requireAdmin` check |
| `plan` | `String` enum `UserPlan` | Default `UserPlan.FREE`; drives quota/credit gates |
| `status` | `'active' \| 'disabled' \| 'deleted'` | Lifecycle; checked on every JWT-authenticated request |
| `emailVerified` | `Boolean` | Default `false`; login blocked until verified |
| `emailVerificationCode` | `String \| null` | 6-digit numeric code; 15-minute TTL |
| `emailVerificationExpiry` | `Date \| null` | Expiry for email code |
| `registeredMachineId` | `String \| null` | SHA-256 of VSCode `machineId`; one device per account |
| `apiKeys` | `[String]` | **Legacy — stores plaintext keys (migration in progress)** |
| `apiKeyHashes` | `[ApiKeyHash]` | New format: HMAC-SHA256 hash + metadata + optional `revokedAt` |

**Password hashing:** bcryptjs with `genSalt(12)` — runs on `pre('save')` hook when `isModified('password')`.

**toJSON transform** deletes `password`, `_id`, `__v` and adds `id` alias — passwords are NOT returned in standard API responses.

---

## 5. Permission Matrix — Every Route File

### `routes/auth.ts` — mounted at `/api/v1/auth`

| Method | Path | Middleware Chain |
|--------|------|-----------------|
| POST | `/register` | `validateRequest(registerSchema)` only — **no rate limit** |
| POST | `/verify-email` | none — **no rate limit, no auth** |
| POST | `/resend-verification` | none — **no rate limit, no auth** |
| POST | `/login` | `validateRequest(LoginRequestSchema)` only — **no rate limit** |
| POST | `/refresh` | `validateRequest(RefreshTokenSchema)` only — **no rate limit** |
| GET | `/me` | `authenticate` |
| PATCH | `/profile` | `authenticate`, `validateRequest` |
| POST | `/change-password` | `authenticate`, `validateRequest` |
| GET | `/preferences` | `authenticate` |
| PATCH | `/preferences/notifications` | `authenticate`, `validateRequest` |
| POST | `/bind-machine` | `authenticate` |
| POST | `/api-key` | `authenticate` |

### `routes/admin.ts` — mounted at `/api/v1/admin`

Router-level: `router.use(authenticate, requireAdmin)` — **all admin routes require auth + admin role**.

| Method | Path | Additional middleware |
|--------|------|----------------------|
| GET | `/stats` | none beyond router-level |
| GET | `/validations/recent` | none beyond router-level |
| GET | `/validations/:id` | none beyond router-level |
| GET | `/analytics/usage` | none beyond router-level |
| GET | `/users` | none beyond router-level |
| PATCH | `/users/:id/plan` | none beyond router-level |
| DELETE | `/users/:id` | none beyond router-level |
| PATCH | `/users/:id/role` | none beyond router-level |

### `routes/validate.ts` — mounted at `/api/v1/validate`

All protected routes: `authenticate, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(...)`. The `createRateLimiter` and `createBurstLimiter` are **imported but never applied** to any route handler.

| Method | Path | Full chain |
|--------|------|-----------|
| POST | `/stream` | auth, abuse, quota, credit, validate |
| POST | `/sync` | auth, abuse, quota, credit, validate |
| POST | `/scoped-sync` | auth, abuse, quota, credit, validate |
| POST | `/async` | auth, abuse, quota, credit, validate |
| GET | `/result/:jobId` | `authenticate` only |
| POST | `/batch` | auth, abuse, quota, credit, validate |
| POST | `/code` | auth, abuse, quota, credit, validate |
| POST | `/text` | auth, abuse, quota, credit, validate |
| POST | `/design` | auth, abuse, quota, credit, validate |
| POST | `/stream-session` | auth, abuse, quota, credit, validate |
| GET | `/stream/:sessionId` | `authenticate` only |
| POST | `/stream-session-files` | auth, abuse, quota, credit, validate |

### `routes/feedback.ts` — mounted at `/api/v1/feedback`

All routes: `authenticate` + `validateRequest` (where applicable).

### `routes/usage.ts` — mounted at `/api/v1/usage`

All routes: `authenticate` only.

### `routes/modelProviders.ts` — mounted at `/api/v1/model-providers`

All routes: `authenticate` + `validateRequest` (where applicable).

### `routes/plan.ts` — mounted at `/api/v1/plan`

All routes: `authenticate`.

### `routes/agent.ts` — mounted at `/api/v1/agent`

| Method | Path | Middleware |
|--------|------|-----------|
| POST | `/plan` | `authenticate` |

### `routes/health.ts` — mounted at `/api/v1/health`

| Method | Path | Middleware |
|--------|------|-----------|
| GET | `/` | **None** — public endpoint, returns DB/AI status |

**Note:** The health endpoint reveals `ANTHROPIC_API_KEY` presence state (`aiHealthy.claude: !!process.env.ANTHROPIC_API_KEY`). This is low-risk but discloses infrastructure configuration.

### `integrations/autofix/router.ts` — mounted at `/api/v1/autofix`

| Method | Path | Middleware |
|--------|------|-----------|
| POST | `/` | `authenticate` |
| GET | `/:taskId/status` | requires inspection (see note below) |

**Note:** Only the `POST /` autofix start endpoint was confirmed to have `authenticate`. The remaining endpoints (status, diff, snapshot, accept, reject) were not shown to have explicit auth middleware applied per-route — the router itself does not apply router-level auth. This requires further investigation (see P0 flag below).

### `server.ts` — global routes

| Path | Middleware |
|------|-----------|
| `GET /health` | **None** — public, returns uptime/version |
| `/api/github-pr` | **None** (intentional — GitHub App webhook; relies on HMAC signature verification internal to `prReviewer`) |

### WebSocket (`websocket/index.ts`)

Socket.io middleware authenticates every connection via JWT or API key before any handler runs.

---

## 6. Rate Limiting

### What is actually applied

There are **two rate-limit middleware files** (`rateLimit.ts` — custom in-memory Map, and `rateLimiter.ts` — wraps `express-rate-limit`). Both define limiters, but actual application to routes is minimal:

| Limiter | Applied Where | Window | Limit | Key |
|---------|--------------|--------|-------|-----|
| `createRateLimiter()` (rateLimiter.ts) | Imported in validate.ts but **never used** | 1 min | plan-based rpm | user or IP |
| `createBurstLimiter()` (rateLimiter.ts) | Imported in validate.ts but **never used** | 10 sec | plan-based burst/6 | user or IP |
| `freeUserRateLimit` (rateLimit.ts) | **Not applied to any route** | 30 sec | 1 req | user |
| `proUserRateLimit` (rateLimit.ts) | **Not applied to any route** | 10 sec | 3 req | user |
| `ipRateLimit` (rateLimit.ts) | **Not applied to any route** | 1 min | 10 req | IP |
| `globalRateLimit` (rateLimit.ts) | **Not applied to any route** | 1 sec | 5 req | IP |

**Conclusion:** Rate limiting infrastructure exists but is effectively a dead letter — no route in the application actually applies any rate limiter middleware. Login, registration, and validation endpoints are all unlimited.

### Plan-based limits (config)

Defined in `config.rateLimits` but only consulted by the orchestrator internally:

| Plan | rpm | burst |
|------|-----|-------|
| free | 10 | 20 |
| pro | 60 | 120 |
| team | 120 | 240 |
| enterprise | 500 | 1000 |

---

## 7. Dashboard Auth (`apps/dashboard/src/middleware.ts`)

The Next.js middleware runs on all paths except `_next/static`, `_next/image`, and `favicon.ico`.

**Public paths** (no auth check): `/`, `/login*`, `/signup*`, `/register*`, `/api*`, `/docs*`, `/health*`, `/about*`

**Protected paths**: everything else — checks for `accessToken` cookie.

**Admin path check** (`/admin*`): Makes a server-side fetch to `/api/auth/me` passing the `accessToken` cookie and checks `user.role === 'admin'`. If the role check fails or the fetch throws, user is redirected to `/dashboard` (not `/login`).

**Critical gap:** The dashboard middleware reads the `accessToken` cookie but **does not verify the JWT signature itself** — it relies entirely on the `/api/auth/me` endpoint to validate the token. If that endpoint is unavailable (network error, 5xx), the `catch` block redirects to `/dashboard` instead of `/login`, meaning a user with an expired cookie could reach `/dashboard` on an API outage. This is low severity since the API routes themselves still require auth.

**Another gap:** The middleware passes `accessToken` to a local `/api/auth/me` path — in Next.js, `/api/...` routes are exempted from the middleware entirely (line 6). This means the middleware calls a Next.js API route that presumably proxies to the Express backend, but the exact implementation is not visible in this middleware file alone.

---

## 8. Extension Auth (`extensions/vscode/src/`)

### Token storage (`auth/SecretsManager.ts`)

| Secret | Storage Key | Where stored |
|--------|------------|-------------|
| Access Token | `aiValidator.accessToken` | VSCode `context.secrets` (OS keychain / Windows Credential Manager / libsecret) |
| Refresh Token | `aiValidator.refreshToken` | VSCode `context.secrets` |
| Platform API Key | `aiValidator.apiKey` | VSCode `context.secrets` |
| BYOK API Key | `aiValidator.byokApiKey` | VSCode `context.secrets` |

**One-time migration:** On initialization, `SecretsManager` reads any legacy values from `WorkspaceConfiguration` (plaintext settings), moves them to SecretStorage, then clears the settings keys. This correctly remediates prior exposure of keys in `settings.json`.

### How tokens are sent

`AuthManager.ts` uses `axios` to POST credentials to `${apiUrl}/api/v1/auth/login`, receives `{ accessToken, refreshToken }`, stores via `context.secrets.store(...)`.

Subsequent API calls retrieve the token via `context.secrets.get('aiValidator.accessToken')` and attach it as `Authorization: Bearer <token>`.

The extension sends `vscode.env.machineId` on login for device binding.

### Token refresh logic

- Timer checks every **5 minutes**; refreshes if token expires in < 5 minutes.
- Concurrent 401 responses are coalesced via `refreshWithLock()` — a single refresh call is shared.
- On 401 from the refresh endpoint, `forceLogoutOnce()` clears credentials and notifies the user exactly once.

### Client-side decode

`decodeToken()` in `AuthManager.ts` base64-decodes the JWT payload **without signature verification**. This is documented with a security notice in the code and is used only for UI decisions (expiry timer). All security enforcement is on the server side.

---

## 9. Device Fingerprinting (`services/AbuseProtectionService.ts`)

The `DeviceFingerprint` model stores device identifiers per user.

**Fingerprint generation:**
```typescript
SHA-256( userId + ":" + ipAddress + ":" + userAgent + ":" + extensionId )
  → hex.substring(0, 32)
```
`userId` is included in the hash to prevent cross-user collisions (i.e., two different users on the same device generating the same fingerprint).

**Limits:**
- Max 5 devices per user (`MAX_DEVICES_PER_USER = 5`).
- IP abuse check: if more than 3 distinct accounts use the same IP within 24 hours, block the 4th+ new account.

**Graceful degradation:** All DB errors in `checkAbuse` silently allow the request through (`return { allowed: true }`). This is a conscious "fail open" design that prevents a DB outage from locking all users out.

**TOCTOU race:** `checkAbuse()` and `registerDevice()` are called as separate operations in `abuseProtectionMiddleware`. There is a `checkAndRegisterDevice()` atomic helper that was not used by the middleware — the non-atomic path means two simultaneous requests from the same new device could both pass the device-limit check and both register.

---

## 10. Abuse Protection Flow

`abuseProtectionMiddleware` (`middleware/abuseProtection.ts`) is applied to all heavy validation endpoints:

```
1. Require req.user (returns 401 if missing)
2. Extract userId, ipAddress, userAgent, extensionId (x-extension-id header)
3. AbuseProtectionService.checkAbuse({ ... })
   a. generateFingerprint (SHA-256 w/ userId)
   b. DeviceFingerprint.findOne({ deviceId, isBlocked:true }) → block if found
   c. DeviceFingerprint.distinct('userId', { ipAddress, last24h }) → block if >3 accounts + this userId not in list
   d. DeviceFingerprint.countDocuments({ userId }) → block if >= 5 devices
4. If blocked → 403 ABUSE_DETECTED
5. AbuseProtectionService.registerDevice({ ... }) — upsert deviceId w/ lastSeen
6. next()
```

DB errors at any step allow the request through (fail-open). `registerDevice` errors throw and are caught by the outer try/catch in the middleware, which also allows through.

---

## SECURITY FLAGS

---

### [P0] — Hardcoded JWT Secret Fallback Used in Non-Production Environments
**File:** `apps/api/src/config/index.ts:53`  
**Category:** Security  
**Finding:** When `NODE_ENV` is not `'production'` and `JWT_SECRET` is unset, the config falls back to `'development-only-default-secret-min-32-chars-long'`. If a staging or CI environment runs without `NODE_ENV=production`, this secret is used. Additionally, `apps/api/src/utils/crypto.ts:3` has a separate fallback: `const API_KEY_HASH_SECRET = process.env.API_KEY_HASH_SECRET || process.env.JWT_SECRET || 'default-secret-change-in-production'` — this `'default-secret-change-in-production'` fallback is shorter and weaker and applies to API key HMAC in any environment where `API_KEY_HASH_SECRET` and `JWT_SECRET` are both unset.  
**Impact:** An attacker knowing the default secret can forge valid JWTs for any user, including admins. The crypto.ts fallback enables precomputation of API key hashes.  
**Fix:** (1) Remove the fallback string entirely; throw unconditionally if `JWT_SECRET` is unset regardless of `NODE_ENV`. (2) In `utils/crypto.ts`, throw if `API_KEY_HASH_SECRET` is unset — never fall back to a known string.

---

### [P0] — No Rate Limiting on Login, Registration, or Token Endpoints
**File:** `apps/api/src/routes/auth.ts` (all routes), `apps/api/src/routes/index.ts`  
**Category:** Security  
**Finding:** `POST /auth/login`, `POST /auth/register`, `POST /auth/refresh`, `POST /auth/verify-email`, and `POST /auth/resend-verification` have zero rate-limiting middleware. The two rate-limit middleware files (`rateLimit.ts`, `rateLimiter.ts`) define functional limiters, but none are applied anywhere in the actual route definitions. `createRateLimiter` and `createBurstLimiter` are imported in `validate.ts` but never invoked.  
**Impact:** Brute-force attacks against `/auth/login` are unlimited. Account enumeration via `/auth/resend-verification` is unlimited. Password spray attacks at scale are trivially possible.  
**Fix:** Apply IP-based rate limiting at the router level in `setupRoutes()` or in `auth.ts` directly: `router.post('/login', ipRateLimit, ...)` using the existing `ipRateLimit` (10 req/min/IP) or a tighter limit (e.g., 5 req/15min/IP for login). Apply `globalRateLimit` as a global Express middleware in `server.ts`.

---

### [P0] — Autofix Endpoints Potentially Unprotected Beyond the Start Route
**File:** `apps/api/src/integrations/autofix/router.ts`  
**Category:** Security  
**Finding:** Only `POST /` (start autofix) was confirmed with `authenticate` middleware. The remaining routes — `GET /:taskId/status`, `GET /:taskId/diff`, `GET /:taskId/snapshot`, `POST /:taskId/accept`, `POST /:taskId/reject` — need to be confirmed. The router does not apply `router.use(authenticate)` at the top level, so any route defined without per-route `authenticate` is unauthenticated.  
**Impact:** If status/diff/snapshot endpoints are unauthenticated, any user who guesses or enumerates a `taskId` can read the AI-generated file diffs (which contain source code) or accept/reject file changes on behalf of another user.  
**Fix:** Read the remaining route handlers in `autofix/router.ts` and confirm each has `authenticate`. Add `router.use(authenticate)` at the top of the router as a router-level guard.

---

### [P0] — Legacy Plaintext API Keys Still Stored and Queried
**File:** `apps/api/src/middleware/auth.ts:49-55`, `apps/api/src/models/User.ts:67-69`  
**Category:** Security  
**Finding:** The `authenticate` middleware queries `{ apiKeys: apiKey }` — matching raw plaintext keys stored in the legacy `apiKeys` array field. The User schema still defines `apiKeys: [{ type: String }]`. New keys are stored as HMAC hashes in `apiKeyHashes`, but the migration has not removed old plaintext keys from the database.  
**Impact:** Plaintext API keys in MongoDB mean a database read or backup exposure directly yields usable credentials. Any DB breach results in immediate full account takeover for all users with legacy keys.  
**Fix:** Run a one-time migration script to hash all existing `apiKeys` entries into `apiKeyHashes` and clear the `apiKeys` array. Remove the `{ apiKeys: apiKey }` branch from the `$or` query in `auth.ts`. Drop the `apiKeys` schema field.

---

### [P0] — WebSocket API Key Auth Does Not Verify Key, Fabricates userId
**File:** `apps/api/src/websocket/index.ts:32-35`  
**Category:** Security  
**Finding:** When an API key is provided to the WebSocket endpoint (no JWT), the code sets:
```typescript
socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
socket.userPlan = 'free' as UserPlan;
```
The key is never validated against the database. Any string passed as `apiKey` results in a successful "authenticated" socket with a fabricated userId.  
**Impact:** Unauthenticated WebSocket connections can masquerade as authenticated users. Any real-time features gated on socket authentication are bypassed.  
**Fix:** Replicate the API key lookup from `auth.ts` (hash the key, query `User.findOne`) before setting `socket.userId`. Reject the connection if the key is invalid.

---

### [P1] — Access Token Default Expiry Is 30 Minutes (Acceptable But Config Must Be Validated)
**File:** `apps/api/src/config/index.ts:54`  
**Category:** Security  
**Finding:** `jwtExpiry` defaults to `'30m'` when `JWT_EXPIRY` is not set. The `verify-email` and `login` routes reference `config.auth?.jwtExpiry || '15m'` as fallback — meaning if `config.auth.jwtExpiry` is the empty string, the fallback is `'15m'`. The refresh token is `7d`, which is long.  
**Impact:** 30-minute access tokens are reasonable. The 7-day refresh token is a long window — if a refresh token is stolen, the attacker has 7 days of continuous access (constrained only by the fact that refresh tokens are not rotated: the server issues a new access token but does not invalidate the old refresh token).  
**Fix:** (1) Implement refresh token rotation: when `/auth/refresh` is called, issue a new refresh token and invalidate (or store a version counter for) the old one. (2) Consider reducing `REFRESH_EXPIRY` to `24h` or `48h` for free-plan users.

---

### [P1] — No Rate Limiting on Any Route in Practice
**File:** `apps/api/src/routes/validate.ts:9`, `apps/api/src/middleware/rateLimit.ts:110-132`  
**Category:** Security  
**Finding:** Beyond the auth route finding above, ALL routes — including expensive AI validation endpoints — have no HTTP-layer rate limiting. The `abuseProtectionMiddleware` provides per-device blocking but is not a rate limiter. The quota system (`quotaCheckMiddleware`) limits monthly totals, not request rate. `createRateLimiter`/`createBurstLimiter` are imported but never instantiated and applied.  
**Impact:** A user can make thousands of requests per second to validation endpoints, exhausting backend AI API credits and causing DoS for other users even within the same plan quota window.  
**Fix:** Instantiate rate limiters and apply them: `const rateLimiter = createRateLimiter(); const burstLimiter = createBurstLimiter();` then add them to the validate route chain before `authenticate`.

---

### [P1] — Dashboard Middleware Does Not Redirect Expired Sessions to `/login` on API Error
**File:** `apps/dashboard/src/middleware.ts:55-60`  
**Category:** Security  
**Finding:** In the `catch` block for admin path checks, the user is redirected to `/dashboard` instead of `/login`. An attacker with an expired `accessToken` cookie who triggers a network error to the `/api/auth/me` call could potentially access the `/dashboard` page.  
**Impact:** Non-admin users could reach `/dashboard` with stale cookies during API outages. Dashboard page-level auth checks would still protect data, but the UX security boundary is weakened.  
**Fix:** In the `catch` block, redirect to `/login` with `?next=` param, not `/dashboard`.

---

### [P1] — Email Verification Code Uses `Math.random()` (Not Cryptographically Secure)
**File:** `apps/api/src/routes/auth.ts:57`, `apps/api/src/routes/auth.ts:182`, `apps/api/src/routes/auth.ts:215`  
**Category:** Security  
**Finding:** `Math.floor(100000 + Math.random() * 900000).toString()` generates the 6-digit verification code. `Math.random()` is not cryptographically secure.  
**Impact:** On V8, `Math.random()` is XorShift128+ which is predictable given two observed values. An attacker who registers two accounts could predict the verification code for a third account registered in sequence.  
**Fix:** Replace with `crypto.randomInt(100000, 1000000).toString()` (Node.js built-in CSPRNG).

---

### [P1] — TOCTOU Race in Abuse Protection: Check and Register Are Non-Atomic
**File:** `apps/api/src/middleware/abuseProtection.ts:28-53`, `apps/api/src/services/AbuseProtectionService.ts:37-91`  
**Category:** Security  
**Finding:** `abuseProtectionMiddleware` calls `checkAbuse()` and `registerDevice()` as two separate async operations. A concurrent atomic alternative (`checkAndRegisterDevice`) exists but is not used. Under concurrent load, two simultaneous requests from the same new device could both pass the device-count check (both read count < 5) and both register (resulting in count becoming 5 or 6, exceeding the limit).  
**Impact:** Device limit of 5 can be exceeded by race. Low practical risk but allows bypassing the device limit via rapid concurrent requests.  
**Fix:** Replace the separate `checkAbuse` + `registerDevice` calls in `abuseProtectionMiddleware` with the existing `AbuseProtectionService.checkAndRegisterDevice()` method.

---

### [P2] — JWT `sub` Claim Not Re-Validated Against Token on Refresh
**File:** `apps/api/src/routes/auth.ts:314-330`  
**Category:** Security  
**Finding:** The `/refresh` endpoint verifies the refresh token's signature and checks `decoded.type === 'refresh'`, then issues a new access token. However, it does not check the user's `status` field — a disabled/deleted user whose refresh token has not expired will receive a new access token.  
**Impact:** Disabled accounts can silently regain access via the refresh flow.  
**Fix:** After `User.findById(decoded.sub)`, add a status check: `if (user.status !== 'active') throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED')`.

---

### [P2] — `validate.ts` Imports Rate Limiters That Are Never Used (Dead Code)
**File:** `apps/api/src/routes/validate.ts:9`  
**Category:** Architecture  
**Finding:** `import { createRateLimiter, createBurstLimiter } from '../middleware/rateLimiter'` — these are imported but `createRateLimiter()` and `createBurstLimiter()` are never called in the file. No rate limiter instance is created or applied to any validate route handler.  
**Impact:** False sense of security — a developer reviewing imports may assume rate limiting is active when it is not.  
**Fix:** Either instantiate and apply the limiters (the correct fix, also addressing P1 above), or remove the dead import.

---

### [P2] — `ConfigurationManager.ts` Still Exposes `apiKey` in `getAll()`
**File:** `extensions/vscode/src/config/ConfigurationManager.ts:28`  
**Category:** Security  
**Finding:** `getAll()` returns `apiKey: this.get('apiKey')`. After the migration to `SecretsManager`, `apiKey` in `WorkspaceConfiguration` should be empty (cleared on init), but `getAll()` still reads it. If migration has not run yet for a given user, `getAll()` returns the plaintext key from settings.  
**Impact:** Any code that calls `getAll()` and logs or serializes the result could inadvertently leak the API key to log files or telemetry.  
**Fix:** Remove `apiKey` and any key fields from `getAll()`. API keys should only be read via `SecretsManager.getApiKey()`.

---

### [P2] — Validation Error Details Not Returned to Client
**File:** `apps/api/src/middleware/validation.ts:17-19`  
**Category:** Architecture  
**Finding:** `validateRequest` catches `ZodError`, maps the individual field errors to `errors` array, but then discards that array and only passes `new AppError('Validation failed', 422, 'VALIDATION_ERROR')` to `next()`. The per-field error details are computed but never sent to the caller.  
**Impact:** API clients (including the VSCode extension) receive no actionable field-level feedback on malformed requests, making debugging difficult.  
**Fix:** Include `details: errors` in the `AppError` constructor or pass it separately in the error response body.

---

## Summary Table

| ID | Severity | Title | File |
|----|----------|-------|------|
| F-01 | P0 | Hardcoded JWT/API-key secret fallback | `config/index.ts:53`, `utils/crypto.ts:3` |
| F-02 | P0 | No rate limiting on auth endpoints | `routes/auth.ts` (all) |
| F-03 | P0 | Autofix non-start endpoints may lack auth | `integrations/autofix/router.ts` |
| F-04 | P0 | Legacy plaintext API keys still queried | `middleware/auth.ts:49`, `models/User.ts:67` |
| F-05 | P0 | WebSocket API key auth fabricates userId | `websocket/index.ts:32` |
| F-06 | P1 | No refresh token rotation (7d window) | `routes/auth.ts:277` |
| F-07 | P1 | No rate limiting on any route in practice | `routes/validate.ts:9` |
| F-08 | P1 | Dashboard catch block redirects to /dashboard | `dashboard/src/middleware.ts:55` |
| F-09 | P1 | Email verification code uses Math.random() | `routes/auth.ts:57,182,215` |
| F-10 | P1 | TOCTOU race in abuse protection | `middleware/abuseProtection.ts:47-53` |
| F-11 | P2 | Refresh endpoint skips account status check | `routes/auth.ts:321` |
| F-12 | P2 | Dead rate-limiter imports in validate.ts | `routes/validate.ts:9` |
| F-13 | P2 | ConfigurationManager.getAll() exposes apiKey | `extensions/vscode/src/config/ConfigurationManager.ts:28` |
| F-14 | P2 | Validation error details discarded | `middleware/validation.ts:17` |

**Confirmed secure:**
- bcrypt rounds = 12 (above P1 threshold of 10)
- `toJSON()` transform removes `password` from all User documents
- Admin routes use router-level `authenticate + requireAdmin` (no bypass possible)
- JWT algorithm explicitly whitelisted (`HS256` only — no `alg:none` attack)
- API key hashes use HMAC-SHA256 with timing-safe comparison
- VSCode tokens stored in OS keychain via `context.secrets`, not `settings.json`
- Account status checked on every JWT-authenticated request (DB round-trip)
