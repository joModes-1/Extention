# Security Audit Report — AI Validator

> **Filled by**: Phase 8 of the reverse scan
> **Source**: All source files examined, grep searches executed
> **Purpose**: Every security vulnerability found in the codebase

---

## Hardcoded Secrets Search Results

**Command**: `grep -r "sk_live\|sk_test\|API_KEY\s*=\s*['\"][a-zA-Z0-9]" --include="*.ts" --include="*.js" -l`
**Result**: No hardcoded secrets found in source code files. All credentials are in `.env` (gitignored).

**Live credentials found in `.env` file** (NOT committed to git, but present in workspace):
- MongoDB: `mongodb+srv://jomodes765_db_user:passWORD4321@cluster0.fjozn70.mongodb.net/villa_db`
- Redis: `redis://default:H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr@redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com:15687`
- OpenRouter API Key: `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`
- PesaPal: Consumer key + secret
- SMTP: Gmail app password for jomodes765@gmail.com
- GitHub App ID: 3918027, Webhook secret
- GitHub OAuth: Client secret
- JWT Secret
- GitHub App Private Key: Full RSA PEM
- PESAPAL_ENV=production, but PESAPAL_IPN_URL=http://localhost:3000 (MISMATCH)

## Sensitive Data in Logs

**Command**: `grep -r "console.log\|logger.log\|this.logger" --include="*.ts" -n | grep -i "password\|token\|secret\|key\|mfa"`
**Result**: No direct matches. However, numerous `console.log/error/warn` calls exist that could inadvertently log sensitive data.

## process.env Without Default Values

**Notable instances without defaults or validation**:
- `EmailService.ts:4-9` — SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS all used without defaults
- `routes/index.ts:26-28` — GITHUB_APP_ID!, PRIVATE_KEY!, WEBHOOK_SECRET! with non-null assertions, no runtime validation
- `server.ts:74` — `DISABLE_DATABASE` used without default

---

## Complete Security Findings (Standardized IDs)

### SEC-001 | P0 — Controller method with no auth guard

**File**: `apps/api/src/routes/validate.ts:1047, 1150`
**Category**: Security
**Finding**: Two stream endpoints have no authentication middleware. Any user who knows a sessionId can poll status or cancel streams belonging to other users.
**Impact**: Information disclosure (session data, file paths, validation results). Denial-of-service (cancel another user's validation stream).
**Fix**: Add `authenticate` middleware to both endpoints.

### SEC-005 | P0 — Production .env file with live credentials

**File**: `apps/api/.env` (entire file)
**Category**: Security
**Finding**: The `.env` file contains ~15 live production credentials including MongoDB URI, Redis URL, OpenRouter API key, PesaPal credentials, SMTP app password, GitHub App private key (RSA PEM), GitHub OAuth client secret, JWT secret.
**Impact**: Filesystem access to the server compromises 7+ external services.
**Fix**: Rotate ALL credentials immediately. Use secrets manager. Never keep production .env on disk.

### SEC-005 | P0 — .env.example contains real host/username

**File**: `apps/api/.env.example:6`
**Category**: Security
**Finding**: `.env.example` committed to git contains a real MongoDB host and username.
**Impact**: Repository access reveals MongoDB infrastructure details.
**Fix**: Replace with full placeholder.

### SEC-008 | P0 — Webhook endpoint with no signature verification

**File**: `apps/api/src/routes/plan.ts:170-198`
**Category**: Security
**Finding**: PesaPal IPN webhook accepts orderTrackingId with no cryptographic signature verification.
**Impact**: Attacker can trigger plan upgrades without paying.
**Fix**: Implement PesaPal IPN signature verification.

### SEC-009 | P0 — Raw card data accepted in payment flow

**File**: `apps/api/src/services/PesaPalService.ts:122-154`
**Category**: Security
**Finding**: submitOrder accepts full card details (number, CVV, expiry). Code path supports direct card submission.
**Impact**: Requires PCI-DSS Level 1 compliance. Without it, legally prohibited.
**Fix**: Remove card fields from order body. Always redirect to PesaPal-hosted checkout.

### SEC-010 | P0 — Webhook not idempotent

**File**: `apps/api/src/routes/plan.ts:170-198`
**Category**: Security
**Finding**: PesaPal IPN doesn't store unique event ID for deduplication.
**Impact**: Network retries could cause duplicate processing.
**Fix**: Store providerEventId with unique constraint.

### SEC-013 | P1 — No rate limiting on auth endpoints

**File**: `apps/api/src/routes/auth.ts:46, 198`
**Category**: Security
**Finding**: POST /register and POST /login have no rate limiting.
**Impact**: Brute-force credential attacks, account creation flood.
**Fix**: Apply express-rate-limit: 5 attempts/min/IP.

### SEC-014 | P1 — No rate limiting on payment endpoints

**File**: `apps/api/src/routes/plan.ts:83`
**Category**: Security
**Finding**: POST /plan/upgrade has no rate limiting.
**Impact**: An attacker can create unlimited pending payment records.
**Fix**: Rate limit to 3 upgrade attempts/hour/user.

### SEC-015 | P1 — JWT secret with known default fallback

**File**: `apps/api/src/config/index.ts:48-52`
**Category**: Security
**Finding**: Config falls back to `'development-only-default-secret-min-32-chars-long'` if JWT_SECRET not set.
**Impact**: In dev environments, tokens can be forged using the known default.
**Fix**: Remove default fallback. Throw if not set from environment.

### SEC-018 | P1 — CORS configuration (OK)

**File**: `apps/api/src/server.ts:37-40`
**Category**: Security
**Finding**: PASS — CORS origins are configurable and default to empty array in production (no wildcard).

### SEC-019 | P1 — No explicit Content-Security-Policy

**File**: `apps/api/src/server.ts:36`
**Category**: Security
**Finding**: Helmet applied with defaults. No explicit CSP configured.
**Impact**: Default helmet provides basic protection but CSP is not hardened.
**Fix**: Configure helmet with explicit CSP directives.

### SEC-020 | P2 — TODO/FIXME comments throughout codebase

**File**: Multiple files
**Category**: Security
**Finding**: Extensive FIX/MAJOR FIX/CRITICAL FIX comments indicate known security debt.
**Impact**: Known but unresolved security improvements.
**Fix**: Audit every fix comment; resolve or formally defer.

### Additional Security Findings (beyond standard catalog):

### P1 — No refresh token rotation

**File**: `apps/api/src/routes/auth.ts:303-340`
**Category**: Security
**Finding**: Refresh endpoint issues new access token but does not rotate the refresh token.
**Impact**: Stolen refresh token valid for 7 days.
**Fix**: Implement rotation with family tracking.

### P1 — No logout invalidation

**File**: `apps/api/src/middleware/auth.ts`
**Category**: Security
**Finding**: No token blacklist or invalidation mechanism.
**Impact**: Logged-out sessions valid until token expiry.
**Fix**: Implement token blacklist (Redis or MongoDB).

### P1 — Email verification code in plaintext

**File**: `apps/api/src/models/User.ts:81-82`
**Category**: Security
**Finding**: Verification codes stored as plaintext.
**Impact**: DB breach reveals all user codes.
**Fix**: Store SHA-256 hash.

### P1 — Legacy plaintext API keys still supported

**File**: `apps/api/src/middleware/auth.ts:52`
**Category**: Security
**Finding**: Auth middleware still queries legacy plaintext apiKeys array.
**Impact**: Pre-migration plaintext keys readable from DB.
**Fix**: Complete migration to hashed keys; remove legacy path.

### P1 — Open debug endpoint

**File**: `apps/api/src/routes/modelProviders.ts:212-238`
**Category**: Security
**Finding**: /test-debug returns full Anthropic API response including headers.
**Impact**: Information disclosure.
**Fix**: Remove or restrict to admin role.

### P1 — SSRF risk in model provider URL

**File**: `apps/api/src/routes/modelProviders.ts:51-105`
**Category**: Security
**Finding**: baseUrl from user input used directly in fetch() calls without allowlist validation.
**Impact**: Server-Side Request Forgery — internal network scanning.
**Fix**: Validate baseUrl against allowlist; block private IP ranges.

---

## Rate Limiting Analysis

| Endpoint Group | Limiter | Window | Limit | Keyed By |
|---|---|---|---|---|
| Validation routes | express-rate-limit | 1 min | 10-500 rpm (by plan) | User ID or IP |
| Burst protection | express-rate-limit | 10s | burst/6 | User ID or IP |
| Login/Register | NONE | — | Unlimited | — |
| Plan Upgrade | NONE | — | Unlimited | — |

---

## Security Headers

Helmet applied with default configuration. No explicit CSP set.
**Category**: Security
**Finding**: The `apiKey` field in the ModelProvider schema stores user API keys as plaintext strings. No encryption is applied before persistence.
**Impact**: Any database breach exposes all user BYOK API keys for OpenAI, Anthropic, Google, and other providers. An attacker who gains DB access can use these keys at the user's expense.
**Fix**: Encrypt apiKey at rest using AES-256-GCM before storing. Decrypt only in memory when needed for API calls.

#### [P0] — PesaPal IPN Endpoint Has No Signature Verification

**File**: apps/api/src/routes/plan.ts:170-198
**Category**: Security
**Finding**: The PesaPal IPN webhook at GET /plan/ipn accepts an `orderTrackingId` query parameter with no cryptographic verification. The endpoint calls PesaPal's getTransactionStatus with the same unverified orderTrackingId to confirm payment.
**Impact**: An attacker who discovers or guesses a valid orderTrackingId can trigger plan upgrades for any user without paying, by sending GET requests to the IPN endpoint.
**Fix**: Implement PesaPal IPN signature verification using their RSA public key. Verify the `pesapal_notification_type` and signature before processing.

#### [P0] — Sync Validation Has No Timeout (Infinite Polling)

**File**: apps/api/src/routes/validate.ts:472-488
**Category**: API
**Finding**: The sync validation endpoint enters an infinite while-true loop polling for job completion every 200ms with no timeout or max iterations. If the job never completes (worker crash, queue issue), the HTTP connection hangs indefinitely.
**Impact**: Server resources (file descriptors, memory) are exhausted by hanging connections. Possible denial-of-service condition.
**Fix**: Add a configurable timeout (e.g., 5 minutes) and max polling attempts. Return a 202 with jobId for async fallback after timeout.

#### [P0] — Two Stream Endpoints Have No Authentication

**File**: apps/api/src/routes/validate.ts:1047, 1150
**Category**: Security
**Finding**: `GET /stream/:sessionId/status` and `DELETE /stream/:sessionId` have NO authentication middleware. Any user who knows a sessionId can poll status or cancel streams belonging to other users.
**Impact**: Information disclosure (session data), denial of service (cancel other users' streams).
**Fix**: Add `authenticate` middleware to both endpoints.

#### [P0] — Credit Deduction Can Drive Balance Negative

**File**: apps/api/src/services/CreditService.ts:405-411
**Category**: Data Integrity
**Finding**: `deductActual()` uses `$inc: { creditBalance: -tokensUsed }` with NO `$gte` guard. If a user's balance is lower than the deduction amount, the balance goes negative.
**Impact**: Users can spend credits they don't have. Negative balances accumulate and billing becomes inconsistent.
**Fix**: Use `findOneAndUpdate` with `{ creditBalance: { $gte: tokensUsed } }` to ensure balance never goes negative.

#### [P0] — Cline Autofix YOLO Mode Bypasses All File Security

**File**: apps/api/src/integrations/autofix/router.ts:96-108
**Category**: Security
**Finding**: The autofix pipeline enables Cline's `yoloModeToggled` which causes `shouldAutoApprovalToolWithPath` to return true unconditionally. This means the AI agent can write to ANY file on the filesystem, not just the intended target file.
**Impact**: An attacker who can trigger the autofix endpoint (authenticated) can craft a prompt that modifies arbitrary files on the server filesystem — including configuration files, application code, and system files.
**Fix**: Restrict autofix write operations to the specific workspace directory. Do not use yolo mode. Validate all file paths before writing.

#### [P0] — Hardcoded MongoDB Credentials in .env.example

**File**: apps/api/.env.example:6
**Category**: Security
**Finding**: The .env.example file contains a real MongoDB connection string with credentials: `mongodb+srv://joModes:REDACTED@villa-cluster.oiik8cf.mongodb.net/ai_validator`. While the password says "REDACTED", the username and cluster host are exposed.
**Impact**: This file is committed to the repository. If the repo is public or accessible, attackers know the MongoDB host and can attempt credential stuffing.
**Fix**: Use a placeholder value only, e.g., `mongodb+srv://<username>:<password>@<cluster>.mongodb.net/ai_validator`.

---

### P1 Findings (Fix Before Launch)

#### [P1] — No Rate Limiting on Login/Register

**File**: apps/api/src/routes/auth.ts:46, 198
**Category**: Security
**Finding**: Neither POST /register nor POST /login have rate limiting. An attacker can brute-force credentials or create thousands of accounts.
**Impact**: Account takeover via brute force, resource exhaustion via account creation flood.
**Fix**: Apply express-rate-limit middleware to both endpoints (e.g., 5 attempts per minute per IP).

#### [P1] — No Refresh Token Rotation

**File**: apps/api/src/routes/auth.ts:303-340
**Category**: Security
**Finding**: The refresh endpoint issues a new access token but does NOT issue a new refresh token or invalidate the old one. A stolen refresh token remains valid for 7 days and can be used indefinitely.
**Impact**: Refresh token theft leads to persistent account access.
**Fix**: Implement refresh token rotation: issue a new refresh token on each refresh call, invalidate the old one. Maintain a token family to detect replay.

#### [P1] — No Logout Token Invalidation

**File**: apps/api/src/middleware/auth.ts
**Category**: Security
**Finding**: The logout endpoint (dashboard-side, apps/dashboard/src/app/api/auth/logout/route.ts) only clears cookies on the client. The backend has no mechanism to invalidate JWT tokens or API keys.
**Impact**: Logged-out sessions remain valid until token expiry (up to 30 minutes for access, 7 days for refresh).
**Fix**: Implement a token blacklist (Redis or MongoDB) checked by the authenticate middleware.

#### [P1] — Email Verification Code Stored in Plaintext

**File**: apps/api/src/models/User.ts:81-82
**Category**: Security
**Finding**: The `emailVerificationCode` field stores the 6-digit code as plaintext. A database breach or admin endpoint leak reveals codes.
**Impact**: An attacker with DB read access can verify any user's email.
**Fix**: Store a SHA-256 hash of the verification code. Compare against the hash on verification.

#### [P1] — Open Debug Endpoint Returns Raw API Response

**File**: apps/api/src/routes/modelProviders.ts:212-238
**Category**: Security
**Finding**: `/model-providers/test-debug` returns the FULL response from the Anthropic API, including response headers. This may leak internal API details.
**Impact**: Information disclosure of API behavior and potentially sensitive headers.
**Fix**: Remove this endpoint or restrict to admin role only.

#### [P1] — SSRF Risk in Model Provider URL Handling

**File**: apps/api/src/routes/modelProviders.ts:51-105
**Category**: Security
**Finding**: The `baseUrl` field accepted from user input is used directly in fetch() calls to external APIs without validation against an allowlist. A user could set baseUrl to an internal network address.
**Impact**: Server-Side Request Forgery (SSRF) — internal network scanning, metadata service access (e.g., 169.254.169.254 on cloud providers).
**Fix**: Validate baseUrl against an allowlist of known provider endpoints. Block private IP ranges.

#### [P1] — No Input Validation on Some Endpoint Parameters

**File**: apps/api/src/routes/validate.ts:1047, 1150
**Category**: API
**Finding**: The unauthenticated stream endpoints take `sessionId` as a route parameter with NO validation. Similarly, many endpoints accept query/body parameters without Zod validation.
**Impact**: Invalid/malicious input can cause unexpected behavior or crashes.
**Fix**: Add Zod schema validation to every route parameter.

#### [P1] — Plaintext Legacy API Keys Still Supported

**File**: apps/api/src/middleware/auth.ts:52
**Category**: Security
**Finding**: The authenticate middleware still supports legacy plaintext API keys via `{ apiKeys: apiKey }` in the $or query, even though apiKeys is deprecated.
**Impact**: Any legacy plaintext keys stored in the apiKeys array before migration are leaked if the DB is compromised.
**Fix**: Migrate all legacy keys to hashed format and remove the plaintext lookup path.

#### [P1] — Admin User Hard Deletion

**File**: apps/api/src/routes/admin.ts:192-211
**Category**: Data Integrity
**Finding**: The admin DELETE /users/:id endpoint performs hard deletion (`User.findByIdAndDelete`) instead of soft deletion.
**Impact**: Permanent data loss with no recovery path. Related records cascade-deleted (Credits, ModelProviders).
**Fix**: Implement soft delete by setting user.status = 'deleted'. Keep related records for audit purposes.

---

### P2 Findings (Improvements)

| Severity | Finding | File:Line | Fix |
|---|---|---|---|
| P2 | No CSP or security headers configured | server.ts:36 | helmet() is applied but default headers may not include full CSP |
| P2 | Console.log used alongside winston | Multiple files | Replace all console.log with logger |
| P2 | Commented-out code blocks | orchestrator, multiple files | Remove dead code |
| P2 | No rate limiting on any validate routes (commented out) | validate.ts:286 | Restore rate limiting with plan-based tiers |
| P2 | JWT token snippet logged on auth failure | auth.ts:126-128 | Remove token snippets from logs |
| P2 | No HTTPS enforcement in production (relying on reverse proxy) | server.ts | Add express-sslify or document requirement |
| P2 | Error stack traces exposed in development | errorHandler.ts:49-52 | Acceptable in dev but ensure stripped in prod |
| P2 | No request size validation on file uploads | validate.ts | 10mb limit on JSON body is generous for some scenarios |

---

## Rate Limiting Analysis

| Endpoint Group | Limiter | Window | Limit | Keyed By |
|---|---|---|---|---|
| All validation routes | express-rate-limit | 1 minute | Plan-dependent (10-500 rpm) | User ID or IP |
| Burst protection | express-rate-limit | 10 seconds | Plan-dependent burst/6 | User ID or IP |
| Legacy rate limiter | In-memory Map | 30s-1s | Plan-dependent | User ID or IP |

The commented-out rate limiting on validate.ts is concerning — the express-rate-limit middleware is configured but the comment says "Rate limiting disabled — validations are queued via Agenda."

---

## Security Headers

Helmet is applied with default configuration. No explicit Content-Security-Policy or other custom headers are set.

---

## Hardcoded Secrets Search

| Finding | File:Line | Severity |
|---|---|---|
| MONGODB_URI with credentials in .env.example | apps/api/.env.example:6 | P0 |
| JWT_SECRET declared in .env.example | apps/api/.env.example:10 | P1 |
| API key placeholder values in .env.example | apps/api/.env.example:26-43 | P1 |

---

## TODO/FIXME/HACK Comments

Found in multiple files across the codebase — significant number of FIX comments indicating ongoing patches and known issues.
