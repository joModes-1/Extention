# Security Audit Report — AI Validator
**Phase 8 | Adversarial Security Review**
**Date:** 2026-06-12
**Auditor:** Automated adversarial audit (Claude Sonnet 4.6)
**Scope:** apps/api, apps/dashboard, apps/cli, apps/worker, extensions/vscode, packages/

---

## 1. Executive Summary — Top 5 Critical Findings

| # | Severity | Title | File |
|---|----------|-------|------|
| 1 | **P0** | PesaPal IPN webhook has zero authentication — any attacker can trigger plan upgrades | `apps/api/src/routes/plan.ts:170` |
| 2 | **P0** | `GITHUB_WEBHOOK_SKIP_VERIFY=true` is not blocked in production — forged PR events possible | `apps/api/src/integrations/github-pr-review/webhook-router.ts:101` |
| 3 | **P1** | JWT secret falls back to a known plaintext default in non-production environments | `apps/api/src/config/index.ts:53` |
| 4 | **P1** | API key auth accepts legacy plaintext keys from database — unhashed secrets are queryable | `apps/api/src/middleware/auth.ts:52` |
| 5 | **P1** | No rate limiting on `/auth/login` or `/auth/register` — brute-force and credential-stuffing unblocked | `apps/api/src/routes/auth.ts:198` |

---

## 2. Authentication Security

### JWT Setup

**Config (`apps/api/src/config/index.ts:47–53`)**

```typescript
jwtSecret: (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('...');
  }
  return secret || 'development-only-default-secret-min-32-chars-long';
})(),
```

- **Production guard is present.** JWT_SECRET is required and length-validated (≥32 chars) in production.
- **Non-production weakness.** In `development` and `test` environments, the fallback `'development-only-default-secret-min-32-chars-long'` is a publicly readable string that appears in source code. If `NODE_ENV` is not set or misspelled, the server starts with this known secret in a deployed environment.
- **Algorithm whitelisting is correct.** `apps/api/src/middleware/auth.ts:10` enforces `['HS256']` only — the `alg: none` JWT exploit is blocked.

### Token Handling

- **Access token expiry: 30 minutes** (`config.auth.jwtExpiry = '30m'`). Acceptable.
- **Refresh token expiry: 7 days** (`config.auth.refreshExpiry = '7d'`). Acceptable but no revocation mechanism exists (no token blocklist). A stolen refresh token is valid for its full 7-day lifetime.
- **JWT in query parameter** (`apps/api/src/middleware/auth.ts:32–37`): The `token` query parameter is accepted for SSE. This causes the JWT to appear in server access logs, proxy logs, and browser history. Anyone with log access can impersonate the user.
- **WebSocket token via query** (`apps/api/src/websocket/index.ts:16`): Same issue — `socket.handshake.query.token` exposes the token in the WebSocket upgrade URL.

### API Key Authentication — Legacy Plaintext Bypass

**File:** `apps/api/src/middleware/auth.ts:49–55`

```typescript
const user = await User.findOne({
  $or: [
    { apiKeys: apiKey },          // ← Legacy: raw plaintext key in DB
    { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
  ]
});
```

Legacy `apiKeys` array stores raw, unhashed API keys in MongoDB. Any user with database read access (compromised connection string, MongoDB injection, insider) can extract live API keys directly. No migration has been performed — the `apiKeys` array schema is still defined in `apps/api/src/models/User.ts:68`.

### WebSocket API Key Authentication

**File:** `apps/api/src/websocket/index.ts:32–36`

```typescript
} else {
  socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
  socket.userPlan = 'free' as UserPlan;
}
```

When authenticating via API key on the WebSocket connection, **no database lookup is performed**. Any string in the `apiKey` field is accepted. The socket is assigned a synthetic user ID derived from the first 8 characters of the key and hardcoded to the `free` plan. This means any arbitrary string authenticates a WebSocket connection — it is not a real authentication check.

---

## 3. Authorization Security

### Admin Routes

**File:** `apps/api/src/routes/admin.ts:15`

```typescript
router.use(authenticate, requireAdmin);
```

`requireAdmin` correctly checks `req.user.role === UserRole.ADMIN`. The middleware chain is correct. No bypass found for the admin route itself.

### Dashboard Admin Middleware

**File:** `apps/dashboard/src/middleware.ts:19–61`

The Next.js middleware correctly re-validates admin role by calling `/api/auth/me` on every request to `/admin/*`. However, there is a SSRF-adjacent risk: the middleware calls `fetch(\`${req.nextUrl.origin}/api/auth/me\`)` — the origin is derived from the incoming request, which can be manipulated via `Host` header in some reverse-proxy setups.

### Unauthenticated Routes — Surface Exposure

The following routes are explicitly unauthenticated and expose functionality:

- `GET /api/v1/plan/ipn` — **completely unauthenticated**, no HMAC, no API key (see Section 9).
- `GET /validate/stream/:sessionId/status` (`apps/api/src/routes/validate.ts:1047`) — **no `authenticate` middleware**. Any caller knowing a `sessionId` can poll validation progress/partial results.
- `DELETE /validate/stream/:sessionId` (`apps/api/src/routes/validate.ts:1150`) — **no `authenticate` middleware**. Any caller knowing a `sessionId` can cancel another user's validation session.
- `POST /validate/discover` (`apps/api/src/routes/validate.ts:297`) — **no `authenticate` middleware**. Any unauthenticated caller can trigger the file discovery service against arbitrary `workspaceRoot` paths.

### Missing RBAC Enforcement — Plan Downgrades

**File:** `apps/api/src/routes/plan.ts:107–113`

Any authenticated user can self-downgrade to `FREE` plan without confirmation. While intentional, there is no protection against an attacker with a compromised token silently downgrading high-value accounts.

---

## 4. Input Validation Coverage

### Where Validated (Good)

- **Validation endpoints** (`/validate/sync`, `/validate/async`, `/validate/stream`, `/validate/batch`) use `validateRequest(ValidationRequestSchema)` with Zod schemas.
- **Auth endpoints** use `validateRequest(LoginRequestSchema)` and `validateRequest(registerSchema)` with Zod, including min/max length on passwords.
- **Admin plan/role changes** validate against `Object.values(UserPlan)` and `Object.values(UserRole)` enumerations.
- **File path traversal** is defended by `safeReadTextFile()` at `apps/api/src/routes/validate.ts:60–96` — resolves path, checks against workspace root, rejects null bytes and shell metacharacters.

### Where Missing (Risks)

- **`POST /validate/discover`** (`apps/api/src/routes/validate.ts:297`) — unauthenticated and no Zod schema on `workspaceRoot`. The `workspaceRoot` value is passed to `fileDiscoveryService.discover()`. While discovery does not execute shell commands, the path resolves to arbitrary filesystem locations.
- **`GET /validate/stream/:sessionId/status`** — `sessionId` is used directly in a Map lookup. No length or character validation.
- **WebSocket `subscribe:validation`** (`apps/api/src/websocket/index.ts:55–60`) — `jobId` is only checked for `typeof jobId !== 'string'` but not length-limited, allowing memory exhaustion via very long room names.
- **PesaPal IPN query parameters** (`apps/api/src/routes/plan.ts:171`) — `orderTrackingId` comes from `req.query` with only a `String()` cast, no format validation. Passed directly to `PesaPalService.getTransactionStatus()` which calls PesaPal API. A crafted `orderTrackingId` could cause unexpected PesaPal API behavior.

---

## 5. Secret Management

### Hardcoded Secrets

| File | Line | Issue |
|------|------|-------|
| `apps/api/src/utils/crypto.ts` | 3 | `API_KEY_HASH_SECRET` falls back to `'default-secret-change-in-production'` — a known plaintext. All HMAC-hashed API keys produced with this default are reversible by anyone who knows the fallback. |
| `apps/api/src/config/index.ts` | 53 | JWT secret fallback `'development-only-default-secret-min-32-chars-long'` is committed in source and appears in version history. |
| `apps/api/src/scripts/create-admin.ts` | 19–23 | Admin password `'AdminPass123!'` is hardcoded in script. It is printed to stdout at line 83. |
| `apps/dashboard/src/lib/api-config.ts` | 10 | `API_KEY` falls back to hardcoded `'dashboard-key'` when `NEXT_PUBLIC_API_KEY` is not set. This string becomes the `X-API-Key` header sent on every dashboard API request. |

### Environment Variable Fallback Audit

Dangerous patterns where absence of an env var silently enables an insecure default:

| Variable | Fallback | Risk | File:Line |
|----------|----------|------|-----------|
| `JWT_SECRET` | `'development-only-default-secret-min-32-chars-long'` | Known secret; tokens forged if deployed without env set | `config/index.ts:53` |
| `API_KEY_HASH_SECRET` | Falls through to `JWT_SECRET`, then `'default-secret-change-in-production'` | Known HMAC key; API key hashes are rainbow-table-attackable | `utils/crypto.ts:3` |
| `NEXT_PUBLIC_API_KEY` | `'dashboard-key'` | Known API key sent as `X-API-Key` from dashboard | `dashboard/lib/api-config.ts:10` |
| `CORS_ORIGINS` (prod) | `[]` (empty array) | Silently blocks all CORS but with no warning; misconfiguration is silent | `config/index.ts:31` |
| `MONGODB_URI` (prod) | Warn only, not throw | DB connects to `mongodb://localhost:27017/ai_validator` if unset | `config/index.ts:16–18` |

### `.env` Files in Repo

No literal `.env` files with secrets were found in tracked paths. `apps/api/.env.example` contains placeholder values only — acceptable.

---

## 6. Error Handling Security

### Stack Trace Leakage

**File:** `apps/api/src/middleware/errorHandler.ts:49–53`

```typescript
details: process.env.NODE_ENV === 'development' ? {
  stack: error.stack,
  path: req.path
} : undefined
```

Stack traces are correctly gated behind `NODE_ENV === 'development'`. In production, `details` is omitted. **This is correct.**

However, the `errorHandler` always logs `error.stack` at `logger.error()` level (line 29–34). Depending on the log aggregator configuration, if logs are accessible to non-admin users (e.g., via Render dashboard sharing), internal stack traces are visible.

### Auth Error Message Logging

**File:** `apps/api/src/middleware/auth.ts:124–128`

```typescript
logger.warn('Authentication failed: Invalid or expired token', {
  tokenSnippet: token ? `${token.substring(0, 10)}...${token.substring(token.length - 10)}` : 'null',
  path: req.path
});
```

The first 10 and last 10 characters of the token are logged. For short JWTs or malformed tokens this may log meaningful portions. The header/signature boundary of a JWT is around character 36+ — the first 10 characters are always the `ey` prefix and beginning of the header which is not sensitive, but the pattern is risky if tokens ever shorten (e.g., opaque tokens).

### Admin Password Printed to Stdout

**File:** `apps/api/src/scripts/create-admin.ts:83`

```typescript
console.log(`Password: ${ADMIN_CONFIG.password}`);
```

The hardcoded admin password `'AdminPass123!'` is printed to stdout when the `create-admin` script is run. If CI/CD pipelines capture stdout and store it as an artifact, this password is logged.

---

## 7. Rate Limiting Coverage

### Rate Limit Middleware Inventory

Two separate rate-limiting implementations co-exist:

1. **`apps/api/src/middleware/rateLimiter.ts`** — Uses `express-rate-limit` (npm package), plan-aware, applied on validation routes.
2. **`apps/api/src/middleware/rateLimit.ts`** — Custom in-memory `Map`-based limiter. **Not backed by Redis.** State is lost on restart and does not distribute across multiple instances.

### Coverage Gaps

| Endpoint Group | Rate Limited? | Notes |
|----------------|--------------|-------|
| `POST /validate/sync` | Yes | `createRateLimiter()` + `createBurstLimiter()` imported but not actually applied in route definition (see below) |
| `POST /validate/stream` | No per-IP limit | Only `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware` |
| `POST /auth/login` | **NO** | No rate limiter applied; full brute-force surface |
| `POST /auth/register` | **NO** | No rate limiter; allows unlimited account creation |
| `POST /auth/resend-verification` | **NO** | No rate limiter; email bomber possible |
| `GET /plan/ipn` | **NO** | No rate limiter; no auth; can be spammed |
| `POST /auth/refresh` | **NO** | No rate limiter on token refresh |

**Rate limiter import without usage:**
`apps/api/src/routes/validate.ts:9` imports `createRateLimiter` and `createBurstLimiter` but inspection of all route definitions in that file shows they are never passed as middleware arguments to any `router.post()` or `router.get()` call. The import is dead code.

### In-Memory Rate Limiter Cluster Risk

**File:** `apps/api/src/middleware/rateLimit.ts:10`

```typescript
const rateLimitStore = new Map<string, RateLimitEntry>();
```

This store lives in process memory. On a multi-instance deployment (e.g., Render scaled to 2+ instances), each instance has an independent counter — an attacker can send N requests to each instance, multiplying allowed burst by instance count. The comment on line 9 acknowledges this: `// In-memory store (use Redis in production)`.

---

## 8. Security Headers

### Helmet

**File:** `apps/api/src/server.ts:36`

```typescript
app.use(helmet());
```

`helmet()` is applied with **default configuration**. This means:

- **Content-Security-Policy** is set to helmet's default strict policy. However, helmet defaults do not include a `report-uri` directive — CSP violations are silent.
- **`X-Frame-Options`** is set to `SAMEORIGIN` — correct.
- **`Strict-Transport-Security`** is set by helmet only when `NODE_ENV === 'production'` (helmet v7 behavior). If a staging environment has `NODE_ENV !== 'production'`, HSTS is absent.
- No custom CSP is configured (no `contentSecurityPolicy` options passed). The API is JSON-only so CSP is lower risk, but the dashboard's Next.js does not configure helmet at all (Next.js has its own headers config in `next.config.js` which was not found in scope).

### CORS

**File:** `apps/api/src/server.ts:37–40`

```typescript
app.use(cors({
  origin: config.api.corsOrigins,
  credentials: true
}));
```

- CORS origin is driven by `CORS_ORIGINS` env var (comma-separated list).
- In production with `CORS_ORIGINS` unset, `parseCorsOrigins()` returns `[]` — an empty array. When `cors()` receives an empty array as `origin`, it **reflects the request's `Origin` header back** in `Access-Control-Allow-Origin`. This is equivalent to a wildcard origin (`*`) with `credentials: true`, which is the most permissive CORS configuration possible. This allows any website to make credentialed cross-origin requests.

**File:** `apps/api/src/config/index.ts:31–34`

```typescript
if (env === 'production') {
  console.warn('[CONFIG WARNING] CORS_ORIGINS not set in production...');
  return [];
}
```

The warning is a `console.warn` (not a startup failure). The operator may not see it. The result is a silent CORS open-to-all.

### Socket.IO CORS

**File:** `apps/api/src/server.ts:28–33`

```typescript
const io = new SocketServer(httpServer, {
  cors: {
    origin: config.api.corsOrigins,
    methods: ['GET', 'POST']
  }
});
```

Same `corsOrigins` used — same empty-array risk for WebSocket upgrade requests.

---

## 9. Webhook Security

### PesaPal IPN — No Signature Verification (CRITICAL)

**File:** `apps/api/src/routes/plan.ts:170–198`

```typescript
router.get('/ipn', async (req, res) => {
  const orderTrackingId = String(req.query.orderTrackingId || '');
  // Always acknowledge to stop PesaPal retries
  res.status(200).json(...);
  // ...
  if (status === 'COMPLETED') {
    const pending = await PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } });
    // Upgrades user plan to paid tier
    await User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
```

**There is no authentication, HMAC signature, or shared secret verification on this endpoint.** Any HTTP client that:
1. Knows or guesses a valid `orderTrackingId` (format is a PesaPal UUID, but could be predicted if an attacker initiates their own payment)
2. Has knowledge of the IPN URL (exposed in `PESAPAL_IPN_URL` env var, documented in README)

...can send a forged GET request that triggers plan upgrade logic. The only defense is the check against `PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } })` — but an attacker who starts a legitimate payment flow to obtain a valid `orderTrackingId` can then trigger the IPN before actually completing payment.

PesaPal does support a `pesapalOrderTrackingId` + `pesapalTransactionTrackingId` + `pesapalNotificationType` triple that should be validated, and the `/api/Transactions/GetTransactionStatus` API call does verify status — but the attacker can trigger the IPN at exactly the right moment when a legitimate payment is in-flight for another user.

### GitHub Webhook — Skip-Verify Flag Has No Production Guard

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:101–105`

```typescript
const skipVerify = process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true'
if (skipVerify) {
  log.warn('... Acceptable for local dev only ...')
}
```

If `GITHUB_WEBHOOK_SKIP_VERIFY=true` is set in a production environment (e.g., accidentally committed to `.env`, or set via a hosting dashboard), any HTTP client can POST arbitrary PR events to the webhook endpoint. There is no `NODE_ENV === 'production'` guard that throws a startup error. The log warning is the only protection.

### GitHub Webhook — Raw Body Fallback

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:90–93`

```typescript
const rawBody: Buffer =
  (req as any).rawBody instanceof Buffer
    ? (req as any).rawBody
    : Buffer.from(JSON.stringify(req.body ?? {}), 'utf-8')
```

The `server.ts` `express.json()` middleware (line 42) does **not** configure a `verify` callback to stash `req.rawBody`. Therefore `(req as any).rawBody` is always `undefined` at runtime, and the HMAC is computed against `JSON.stringify(req.body)` — i.e., the re-serialized parsed body. This introduces a subtle bypass: an attacker can craft a payload where `JSON.stringify(JSON.parse(payload))` differs from the original payload bytes (e.g., whitespace, key ordering, Unicode escapes). While GitHub sends compact JSON, this is a fragile verification path. More critically, if an attacker can influence key ordering or whitespace, the signature may still pass even when the body has been modified.

---

## 10. Dependency Security

Based on `apps/api/package.json`:

| Package | Version Pinned | Known Risk |
|---------|---------------|------------|
| `@anthropic-ai/sdk` | `^0.10.0` | Very old (current is 0.30+). Older versions may lack security patches. Audit recommended. |
| `express` | `^4.18.2` | Express 4.x is maintained but has had several CVEs. `^` allows patch updates but not minor security releases if major version changes. |
| `jsonwebtoken` | `^9.0.2` | Current; no known critical CVEs in 9.x. |
| `bcryptjs` | `^2.4.3` | Pure-JS bcrypt — slower than native, acceptable for auth. No known CVEs. |
| `axios` | `^1.6.2` | Version 1.6.x had CVE-2023-45857 (CSRF token leakage in cross-origin requests). Fixed in 1.6.8. The `^` range should auto-resolve. Verify lock file. |
| `socket.io` | `^4.6.0` | Version 4.6.x has had several DoS vulnerability patches. Current is 4.7+. |
| `mongoose` | `^8.0.3` | Relatively new major; watch for breaking security patches. |
| `mongodb` | `^5.8.0` | Pinned to major 5; MongoDB driver 5.x is compatible but 6.x has security improvements. |
| `agenda` | `^4.4.0` | No recent CVEs, but this is an unmaintained package (last release 2022). Scheduler job injection risk if job names are user-controlled. |

**Not found in scope:** No `npm audit` or `pnpm audit` output is available. Automated dependency scanning (Dependabot, Snyk) is not configured.

---

## 11. Data Exposure Risks

### Sensitive Fields in API Responses

- `GET /auth/me` (`apps/api/src/routes/auth.ts:353`) explicitly selects `-password -apiKeys -apiKeyHashes` — password and hashed keys excluded. **Correct.**
- `GET /admin/users` (`apps/api/src/routes/admin.ts:141`) uses `.select('-password -apiKeyHashes -apiKeys')` — correct, sensitive fields excluded.
- `POST /auth/verify-email` response (`apps/api/src/routes/auth.ts:151–158`) returns `accessToken`, `refreshToken`, AND the plain `apiKey` in the response body. The `apiKey` is transmitted once at account verification — this is an intended design (the key is never stored plaintext). However, this response must be transmitted over HTTPS only. If served over HTTP in any environment, the API key is intercepted at issuance.
- `POST /auth/login` response does **not** return the API key. Consistent.

### Health Endpoint Information Disclosure

**File:** `apps/api/src/server.ts:49–56`

```typescript
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    version: config.api.version,
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});
```

The `/health` endpoint is unauthenticated (by design) but exposes `version`, `uptime`, and exact timestamp. Attackers use version strings to target known CVEs. Consider removing `version` from the public health response, or restricting it to internal network only.

**File:** `apps/api/src/routes/health.ts:39`

```typescript
claude: !!process.env.ANTHROPIC_API_KEY
```

The health route exposes which AI providers are configured (`claude: true/false`). This is an information disclosure that reveals backend configuration to unauthenticated callers.

### Error Response Codes — User Enumeration

**File:** `apps/api/src/routes/auth.ts:204–209`

```typescript
const user = await User.findOne({ email });
if (!user) {
  throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
}
const isValid = await user.comparePassword(password);
if (!isValid) {
  throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
}
```

Login returns identical error messages for unknown user vs wrong password — **correct**. No user enumeration via login.

However, `POST /auth/register` (`apps/api/src/routes/auth.ts:53`) returns HTTP 409 `'User already exists'` when the email is taken. This allows **email enumeration via the registration endpoint** — an attacker can discover whether any given email is registered.

---

## 12. Injection Risks

### MongoDB Injection

- No `$where` operator found in any query.
- Mongoose model queries use typed parameters. Direct string interpolation into queries was not found.
- **Potential risk**: `User.findOne({ email })` at `apps/api/src/routes/auth.ts:203` — if `email` is an object (e.g., `{"$gt": ""}`) and Zod validation is bypassed, a NoSQL injection is possible. The `LoginRequestSchema` uses `z.string().email()` which would reject objects — **protected**.

### Command Injection

**`apps/api/src/routes/validate.ts:99–137`**

`execFileAsync('git', ['status', '--porcelain'], { cwd: resolvedPath })` uses `execFile` (not `exec`), which does not invoke a shell. Arguments are passed as an array. The `resolvedPath` is validated against a suspicious-character pattern (line 105: `/[;&|`$(){}[\]\\]/`). **This is safe as implemented.**

**`apps/cli/src/agent/fileScan.ts:58–59`**

```typescript
const out = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf-8' });
```

Uses `execSync` with a **template string** (not array argument form). The `root` variable is the workspace root — if user-supplied and not sanitized, this is a command injection vector via `cwd`. In the CLI context, `root` is typically a local directory from user input, but no character validation is present in `fileScan.ts`. Compare to the API's `validate.ts` which validates `workspaceRoot` before use. **The CLI has no equivalent guard.**

### Path Traversal

Path traversal is defended in `safeReadTextFile()` via `path.resolve()` + `isSubPath()` check. Tested patterns (null bytes, shell metacharacters) are rejected. **Protected for the main validation flow.**

The `POST /validate/discover` endpoint is unauthenticated and accepts `workspaceRoot` from the request body without the same `isSubPath` check that `safeReadTextFile` has — `fileDiscoveryService.discover()` must be audited separately to confirm it does not read outside the requested directory.

---

## 13. TODO/FIXME Debt — Security-Related Open Items

No security-critical `TODO`/`FIXME` markers were found in TypeScript source files under `apps/` or `extensions/`. The search returned only three non-security results:

- `apps/api/src/services/FileDiscoveryService.ts:238` — `'TODO*'` is a glob pattern string literal (not a code comment).
- `apps/cli/src/commands/project.ts:33` — references `process.env.TEMP` (not a security issue).
- `apps/api/src/config/index.ts:64` — standard config line.

However, the following inline comments in source code document known insecure patterns that have not been resolved:

| File | Line | Comment | Risk |
|------|------|---------|------|
| `apps/api/src/middleware/rateLimit.ts` | 9 | `// In-memory store (use Redis in production)` | Rate limit bypass in multi-instance deployment |
| `apps/api/src/middleware/auth.ts` | 51 | `// Legacy: plaintext in apiKeys array (will be migrated)` | Live plaintext API keys in MongoDB |
| `apps/api/src/middleware/auth.ts` | 52 | `{ apiKeys: apiKey }` | Plaintext key lookup never removed |

---

## 14. Complete Findings List — P0 → P1 → P2

---

### [P0] — PesaPal IPN Has No Authentication or Signature Verification

**File:** `apps/api/src/routes/plan.ts:170`
**Category:** Security / Payment Integrity
**Finding:** The `GET /api/v1/plan/ipn` endpoint has no authentication, no HMAC/signature verification, and no IP allowlisting. It accepts `orderTrackingId` from a query parameter and, if PesaPal returns `COMPLETED` for that ID, upgrades the user's plan. An attacker who obtains a valid `orderTrackingId` (by initiating their own payment flow, or by brute-forcing the UUID space) can trigger fraudulent plan upgrades.
**Impact:** Fraudulent plan upgrades. Revenue loss. Denial of legitimate billing controls.
**Fix:**
1. Add PesaPal IP allowlist check — PesaPal documents their IPN source IPs.
2. Implement a shared secret or HMAC verification on the IPN payload.
3. Alternatively, do not trust the IPN as final authority — only set `paidAt` after a second independent `getTransactionStatus()` call from the server side (which this code does do at line 181) but also add source IP validation to gate the trigger.

---

### [P0] — `GITHUB_WEBHOOK_SKIP_VERIFY=true` Not Blocked in Production

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:101`
**Category:** Security / Webhook Integrity
**Finding:** If `GITHUB_WEBHOOK_SKIP_VERIFY=true` is set in a production deployment, all GitHub webhook HMAC signature verification is disabled. The only protection is a log warning. No startup check prevents this configuration.
**Impact:** Any attacker knowing the webhook URL can POST arbitrary `pull_request` events, triggering AI code reviews on any repository the app has access to, potentially leaking code or abusing API credits.
**Fix:**
```typescript
if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true' && process.env.NODE_ENV === 'production') {
  throw new Error('GITHUB_WEBHOOK_SKIP_VERIFY must not be set in production');
}
```
Add this check during app startup or at the time `createWebhookRouter` is called.

---

### [P1] — GitHub Webhook HMAC Computed Against Re-Serialized Body (rawBody Never Set)

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:90–93`
**Category:** Security / Webhook Integrity
**Finding:** `server.ts` uses `express.json({ limit: '10mb' })` without a `verify` callback. Therefore `req.rawBody` is always `undefined`. The HMAC fallback reserializes the parsed body via `JSON.stringify(req.body)`, which may produce different bytes than what GitHub sent (different whitespace, key ordering). This means signature verification is unreliable — it may reject valid webhooks or, with a crafted payload, pass an invalid one.
**Impact:** GitHub webhook events may be dropped silently (false rejection) or the verification bypassed with a payload where `JSON.stringify(JSON.parse(payload)) === JSON.stringify(JSON.parse(forged_payload))`.
**Fix:** Add a `verify` callback to `express.json()` in `server.ts` specifically for the webhook route:
```typescript
app.use('/api/github-pr/webhook', express.raw({ type: 'application/json' }));
// OR: use a verify callback on express.json() that stashes req.rawBody
```

---

### [P1] — No Rate Limiting on Authentication Endpoints

**File:** `apps/api/src/routes/auth.ts:198` (login), `:46` (register), `:166` (resend-verification)
**Category:** Security / Brute Force
**Finding:** `POST /auth/login`, `POST /auth/register`, and `POST /auth/resend-verification` have no rate limiting. The login endpoint allows unlimited password guessing attempts. The register endpoint allows unlimited account creation. The resend-verification endpoint allows unlimited email bombing.
**Impact:** Brute-force credential attacks, account enumeration via timing, email spam abuse.
**Fix:** Apply `ipRateLimit` (60 req/min) from `middleware/rateLimit.ts` and a stricter per-IP limiter (e.g., 10 attempts/15 min) to all auth endpoints. Use `createRateLimiter()` from `rateLimiter.ts` for consistency with the plan-aware system.

---

### [P1] — JWT Secret Fallback Is a Known Plaintext String Committed to Source

**File:** `apps/api/src/config/index.ts:53`
**Category:** Security / Secret Management
**Finding:** The JWT secret falls back to `'development-only-default-secret-min-32-chars-long'` in non-production environments. This string is committed to the git repository. If `NODE_ENV` is not set (e.g., in a CI/test/staging environment that doesn't set the variable), the server issues JWTs signed with this known secret. Anyone can forge valid JWTs for any user ID.
**Impact:** Complete authentication bypass in any environment without `NODE_ENV=production`.
**Fix:** Require `JWT_SECRET` unconditionally, or generate a random secret at startup and log a warning:
```typescript
jwtSecret: process.env.JWT_SECRET ?? (() => { throw new Error('JWT_SECRET is required'); })()
```

---

### [P1] — Legacy Plaintext API Keys Stored and Queried in MongoDB

**File:** `apps/api/src/middleware/auth.ts:52`, `apps/api/src/models/User.ts:68`
**Category:** Security / Secret Management
**Finding:** The `User` model retains an `apiKeys: [String]` array storing raw API keys in plaintext. The authentication middleware queries `{ apiKeys: apiKey }` — a plaintext lookup. Any MongoDB read access (compromised credentials, misconfigured MongoDB Atlas, future injection vulnerability) exposes live API keys directly.
**Impact:** Mass API key compromise with MongoDB read access.
**Fix:** Run a migration to hash all existing keys in `apiKeys` and move them to `apiKeyHashes`. Remove the `apiKeys` schema field and the plaintext lookup branch from `auth.ts:52`.

---

### [P1] — WebSocket API Key Authentication Accepts Any String

**File:** `apps/api/src/websocket/index.ts:32–36`
**Category:** Security / Authentication
**Finding:** When a WebSocket connection authenticates via API key, no database lookup is performed. Any arbitrary string is accepted as a valid API key. The socket receives a synthetic user ID and hardcoded `free` plan.
**Impact:** Any unauthenticated client can establish a "free" WebSocket connection by supplying a random string as `apiKey`. This bypasses authentication entirely for the WebSocket channel.
**Fix:** Perform the same database lookup as in `middleware/auth.ts:49–55` for WebSocket API key authentication. Reject connections where the key is not found.

---

### [P1] — CORS Empty Array Reflects All Origins With Credentials Enabled

**File:** `apps/api/src/config/index.ts:31–34`, `apps/api/src/server.ts:37–40`
**Category:** Security / CORS
**Finding:** When `CORS_ORIGINS` is not set in production, `parseCorsOrigins()` returns `[]`. Passing an empty array to `cors({ origin: [], credentials: true })` causes the cors middleware to reflect any `Origin` header, effectively allowing `Access-Control-Allow-Origin: <any>` with `Access-Control-Allow-Credentials: true`. This is the most dangerous CORS configuration.
**Impact:** Any website can make credentialed cross-origin requests to the API, reading auth cookies and tokens.
**Fix:** Replace the empty array default with a startup error:
```typescript
if (env === 'production' && !process.env.CORS_ORIGINS) {
  throw new Error('CORS_ORIGINS must be set in production');
}
```
Or use `false` (deny all cross-origin) instead of `[]`.

---

### [P1] — `POST /validate/discover` Is Unauthenticated

**File:** `apps/api/src/routes/validate.ts:297`
**Category:** Security / Authorization
**Finding:** The `/discover` endpoint accepts a `workspaceRoot` path and runs file discovery against it with no authentication required. Any unauthenticated client can trigger filesystem enumeration against any path accessible to the API process.
**Impact:** Information disclosure of file system structure, potential resource exhaustion (discovery of 5000 files).
**Fix:** Add `authenticate` middleware to the route:
```typescript
router.post('/discover', authenticate, validateRequest(discoverySchema), async ...)
```

---

### [P1] — `GET /validate/stream/:sessionId/status` and `DELETE /validate/stream/:sessionId` Are Unauthenticated

**File:** `apps/api/src/routes/validate.ts:1047`, `:1150`
**Category:** Security / Authorization
**Finding:** The session status and delete endpoints have no `authenticate` middleware. Any client knowing a `sessionId` (a UUID, but guessable via enumeration) can poll another user's validation results or cancel their session.
**Impact:** Information disclosure of validation content; denial of service against active validation sessions.
**Fix:** Add `authenticate` middleware to both routes and verify that `req.user.id` matches the session owner.

---

### [P1] — `API_KEY_HASH_SECRET` Falls Back to Known Default

**File:** `apps/api/src/utils/crypto.ts:3`
**Category:** Security / Secret Management
**Finding:** `API_KEY_HASH_SECRET` falls back through `JWT_SECRET` to `'default-secret-change-in-production'`. Any API keys hashed with this fallback can be preimage-attacked by anyone who knows the fallback value — they can compute the HMAC for any candidate key and compare against stored hashes.
**Impact:** All HMAC-protected API key hashes are reversible if the server ran without the env var set.
**Fix:** Require `API_KEY_HASH_SECRET` at startup (separate from `JWT_SECRET`). Never share the HMAC secret between JWT signing and API key hashing.

---

### [P1] — No Brute-Force Protection on Email Verification Code

**File:** `apps/api/src/routes/auth.ts:99–163`
**Category:** Security / Authentication
**Finding:** The 6-digit email verification code (`Math.floor(100000 + Math.random() * 900000)`) has only 900,000 possible values. The `POST /auth/verify-email` endpoint has no rate limiting. An attacker can enumerate all 900,000 codes in under 15 minutes (the code's validity window) against an unprotected endpoint.
**Impact:** Account takeover — attacker can verify their own or others' email addresses and receive valid tokens and API keys.
**Fix:** Add aggressive rate limiting (e.g., 5 attempts per email per 15 minutes) to `/auth/verify-email`. Alternatively, switch to a 32-character random token instead of a 6-digit code.

---

### [P1] — Admin Default Password Hardcoded and Printed to Stdout

**File:** `apps/api/src/scripts/create-admin.ts:19–23`, `:83`
**Category:** Security / Secret Management
**Finding:** The admin creation script has `password: 'AdminPass123!'` hardcoded in source. This password is printed to stdout during script execution. If CI/CD pipelines or container startup logs capture stdout, this credential is stored in log systems.
**Impact:** Admin credential exposure; trivial account takeover if default password is not changed.
**Fix:** Remove hardcoded password; require it as a command-line argument or environment variable. Remove the `console.log(`Password: ...`)` line.

---

### [P2] — JWT Tokens Logged in Query Parameters (SSE / WebSocket)

**File:** `apps/api/src/middleware/auth.ts:32–37`, `apps/api/src/websocket/index.ts:16`
**Category:** Security / Authentication
**Finding:** The `token` query parameter is accepted for SSE connections and WebSocket handshakes. JWTs in query parameters appear in access logs, proxy logs, nginx `$request_uri`, and browser history.
**Impact:** JWT exposure to anyone with log access. Session hijacking if logs are compromised.
**Fix:** For SSE, use `Authorization: Bearer` header on the initial HTTP request, or pass the token via a one-time `sessionId` cookie. For WebSocket, use `socket.handshake.auth.token` only (already supported) and remove the query parameter fallback.

---

### [P2] — Email Enumeration via Registration Endpoint

**File:** `apps/api/src/routes/auth.ts:53`
**Category:** Security / Information Disclosure
**Finding:** `POST /auth/register` returns HTTP 409 with `'User already exists'` when an email is already registered. This allows attackers to enumerate registered email addresses.
**Impact:** Targeted phishing, credential stuffing list building.
**Fix:** Return a generic 200 response: "If this email is not already registered, a verification code has been sent." Do not distinguish between new and existing emails during registration.

---

### [P2] — Health Endpoint Exposes Version and Provider Configuration

**File:** `apps/api/src/server.ts:49–56`, `apps/api/src/routes/health.ts:39`
**Category:** Security / Information Disclosure
**Finding:** The unauthenticated `/health` endpoint exposes `version`, `uptime`, and which AI providers are configured (`claude: true/false`).
**Impact:** Assists attackers in targeting specific software versions and understanding backend configuration.
**Fix:** Remove `version` from the public health response. Move detailed health info to an authenticated `/health/detailed` endpoint. Remove the provider configuration flags from the public response.

---

### [P2] — In-Memory Rate Limiter Not Redis-Backed in Production

**File:** `apps/api/src/middleware/rateLimit.ts:10`
**Category:** Security / Rate Limiting
**Finding:** Custom rate limiter uses a `Map` in process memory. Multi-instance deployments multiply the effective rate limit by instance count.
**Impact:** Rate limit bypass at scale; DoS and brute-force protection weakened proportionally to instance count.
**Fix:** Replace `rateLimitStore` with a Redis-backed store (e.g., `rate-limit-redis` store for `express-rate-limit`). The `rateLimiter.ts` file already uses `express-rate-limit` — standardize on it with a Redis store.

---

### [P2] — Rate Limiter Imported But Never Applied on Validate Routes

**File:** `apps/api/src/routes/validate.ts:9`
**Category:** Security / Rate Limiting
**Finding:** `createRateLimiter` and `createBurstLimiter` are imported but not used as middleware on any route in `validate.ts`. All validate routes rely solely on `abuseProtectionMiddleware`, `quotaCheckMiddleware`, and `checkCreditsMiddleware` — none of which are IP-based rate limiters.
**Impact:** An authenticated user can make unlimited requests per second against the validation endpoints until credits/quota are exhausted; an attacker can exhaust compute resources.
**Fix:** Apply `createRateLimiter()` and `createBurstLimiter()` to `router.post('/sync', ...)`, `router.post('/stream', ...)`, etc.:
```typescript
const rateLimiter = createRateLimiter();
const burstLimiter = createBurstLimiter();
router.post('/sync', authenticate, rateLimiter, burstLimiter, ...);
```

---

### [P2] — No Refresh Token Revocation Mechanism

**File:** `apps/api/src/routes/auth.ts:302–340`
**Category:** Security / Session Management
**Finding:** Refresh tokens are 7-day JWTs with no revocation list. If a refresh token is stolen, it remains valid until expiry. There is no `POST /auth/logout` endpoint that invalidates tokens.
**Impact:** Stolen refresh tokens grant 7-day persistent access. Account password change does not invalidate existing tokens.
**Fix:** Implement a token version counter in the `User` model. Embed the version in the JWT. Increment the counter on logout or password change. Verify the version matches on refresh.

---

### [P2] — CLI `execSync` Lacks Input Sanitization for `workspaceRoot`

**File:** `apps/cli/src/agent/fileScan.ts:58–59`
**Category:** Security / Command Injection
**Finding:** `execSync('git diff --name-only HEAD', { cwd: root })` passes `root` as `cwd` without the character-level sanitization applied in `apps/api/src/routes/validate.ts:105`. The CLI processes user-specified paths. On POSIX systems, a maliciously named directory could be leveraged.
**Impact:** Command injection if the CLI processes attacker-controlled paths (lower risk than server-side, but relevant for developer workstation attacks via malicious project directories).
**Fix:** Apply the same suspicious-pattern check from `validate.ts:105` before calling `execSync` in `fileScan.ts`. Prefer `execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root })` (array argument form, no shell invocation).

---

### [P2] — `dashboard-key` Fallback API Key Is Static and Known

**File:** `apps/dashboard/src/lib/api-config.ts:10`
**Category:** Security / Secret Management
**Finding:** `export const API_KEY = process.env.NEXT_PUBLIC_API_KEY || 'dashboard-key'`. This hardcoded fallback is sent as `X-API-Key` on all dashboard API calls. If the backend accepts `'dashboard-key'` as a valid API key (which requires a matching hash in the database — unlikely), it represents a known credential. Even if not functional, it trains developers to treat hardcoded keys as acceptable.
**Impact:** Low direct risk (key must match a DB entry); high risk as a pattern that normalizes hardcoded credentials.
**Fix:** Remove the fallback. Throw an error if `NEXT_PUBLIC_API_KEY` is not set. Dashboard authentication should use JWT cookies, not API keys.

---

## Summary Table

| ID | Severity | Category | Title | File:Line |
|----|----------|----------|-------|-----------|
| F-01 | **P0** | Payment Security | PesaPal IPN has no auth or signature verification | `routes/plan.ts:170` |
| F-02 | **P0** | Webhook Security | `GITHUB_WEBHOOK_SKIP_VERIFY` not blocked in production | `webhook-router.ts:101` |
| F-03 | **P1** | Webhook Security | rawBody never set — HMAC computed against re-serialized body | `webhook-router.ts:90` |
| F-04 | **P1** | Brute Force | No rate limiting on login/register/verify | `routes/auth.ts:198` |
| F-05 | **P1** | Secret Management | JWT secret known plaintext fallback in non-production | `config/index.ts:53` |
| F-06 | **P1** | Secret Management | Legacy plaintext API keys stored and queried in MongoDB | `middleware/auth.ts:52` |
| F-07 | **P1** | Authentication | WebSocket API key accepts any string without DB lookup | `websocket/index.ts:32` |
| F-08 | **P1** | CORS | Empty CORS origin array reflects all origins with credentials | `config/index.ts:31` |
| F-09 | **P1** | Authorization | `/validate/discover` is unauthenticated | `routes/validate.ts:297` |
| F-10 | **P1** | Authorization | Stream status and delete endpoints are unauthenticated | `routes/validate.ts:1047,1150` |
| F-11 | **P1** | Secret Management | `API_KEY_HASH_SECRET` falls back to known default | `utils/crypto.ts:3` |
| F-12 | **P1** | Authentication | 6-digit email OTP brute-forceable with no rate limiting | `routes/auth.ts:99` |
| F-13 | **P1** | Secret Management | Admin password hardcoded and printed to stdout | `scripts/create-admin.ts:19,83` |
| F-14 | **P2** | Authentication | JWT in query param logged in access logs | `middleware/auth.ts:37` |
| F-15 | **P2** | Info Disclosure | Email enumeration via 409 on register | `routes/auth.ts:53` |
| F-16 | **P2** | Info Disclosure | Health endpoint exposes version and AI provider config | `server.ts:49`, `routes/health.ts:39` |
| F-17 | **P2** | Rate Limiting | In-memory rate limiter bypassed in multi-instance deployments | `middleware/rateLimit.ts:10` |
| F-18 | **P2** | Rate Limiting | `createRateLimiter` imported but never applied on validate routes | `routes/validate.ts:9` |
| F-19 | **P2** | Session Management | No refresh token revocation mechanism | `routes/auth.ts:302` |
| F-20 | **P2** | Command Injection | CLI `execSync` lacks input sanitization for workspaceRoot | `cli/agent/fileScan.ts:58` |
| F-21 | **P2** | Secret Management | `dashboard-key` hardcoded fallback API key in dashboard | `dashboard/lib/api-config.ts:10` |
