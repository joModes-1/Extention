# Auth & Security Document — Villa Code (AI Validator)

> Evidence source: discovery phases 03, 08. Scan date 2026-06-12.
> Status: RECONSTRUCTED from code. Every finding has a file:line citation.

---

## 1. Authentication Design

### 1.1 Mechanism

Stateless JWT-based authentication with two token types. Secondary credential path: API keys via `x-api-key` header.

| Token | Expiry | Algorithm | Where Stored (Client) |
|-------|--------|-----------|----------------------|
| Access token | 30m (`JWT_EXPIRY` env) | HS256 | VSCode: `context.secrets` (OS keychain) / Dashboard: `accessToken` cookie |
| Refresh token | 7d (`REFRESH_EXPIRY` env) | HS256 | VSCode: `context.secrets` / Dashboard: `refreshToken` cookie |

### 1.2 Token Creation

Three code sites sign tokens: `POST /auth/verify-email`, `POST /auth/login`, `POST /auth/refresh`.

**Access token claims:**
```json
{ "sub": "<userId>", "email": "<email>", "plan": "<plan>", "role": "<role>" }
```

**Refresh token claims:**
```json
{ "sub": "<userId>", "type": "refresh" }
```

### 1.3 Token Verification Flow

File: `apps/api/src/middleware/auth.ts`

```
Request arrives
  ├─ Has x-api-key header?
  │   YES → hashApiKey(raw) → User.findOne({ $or: [legacy plaintext, hashed] })
  │          found + active → req.user = user → next()
  │          not found → 401 INVALID_API_KEY
  │
  └─ Has Authorization: Bearer OR cookie.accessToken OR ?token= query param?
      NO → 401 AUTH_REQUIRED
      YES → jwt.verify(token, jwtSecret, { algorithms: ['HS256'] })
            → User.findById(decoded.sub)   [DB round-trip every request]
            → check status !== 'disabled'/'deleted'
            → req.user = user → next()
      JWT error → 401 INVALID_TOKEN
```

**Secure aspects confirmed:**
- Algorithm whitelist: `['HS256']` only — `alg:none` attack blocked
- Account status checked on every request (disabled accounts cannot use valid tokens)
- Passwords: bcrypt with 12 rounds — excluded from `toJSON()` transform
- VSCode extension uses OS keychain (not `settings.json`) for token storage

---

## 2. Authorization Design

### 2.1 Roles

| Role | Enum | Middleware | What It Grants |
|------|------|-----------|----------------|
| `user` | `UserRole.USER` | `authenticate` | Access to own resources |
| `admin` | `UserRole.ADMIN` | `authenticate + requireAdmin` | All admin routes (`/api/v1/admin/*`) |
| `enterprise` | `UserRole.ENTERPRISE` | No special middleware | Unlimited quota via plan limits |

### 2.2 Permission Matrix — All Routes

| Route Group | Auth Required | Additional Guard |
|------------|--------------|-----------------|
| `POST /auth/register` | None | — |
| `POST /auth/login` | None | — |
| `POST /auth/verify-email` | None | — |
| `POST /auth/resend-verification` | None | — |
| `POST /auth/refresh` | None | — |
| `GET /auth/me`, profile, preferences, api-key | `authenticate` | — |
| `POST /validate/discover` | **NONE** | — (P0 vulnerability) |
| `GET /validate/stream/:id/status` | **NONE** | — (P0 vulnerability) |
| `DELETE /validate/stream/:id` | **NONE** | — (P0 vulnerability) |
| `POST /validate/stream`, sync, async, batch, etc. | `authenticate` | abuseProtection, quotaCheck, creditCheck |
| `GET /usage/*` | `authenticate` | — |
| `GET,POST /model-providers/*` | `authenticate` | — |
| `POST /plan/upgrade` | `authenticate` | — |
| `GET /plan/ipn` | **NONE** | — (P0 vulnerability) |
| `GET /plan/verify/:id` | `authenticate` | — |
| `POST /agent/plan` | `authenticate` | — |
| `GET,POST /feedback/*` | `authenticate` | — |
| `GET /health` | None | Public by design |
| `GET /api/v1/admin/*` | `authenticate + requireAdmin` | Router-level |
| `POST /api/v1/autofix/` | `authenticate` | — |
| `GET /api/v1/autofix/:taskId/*` | Unconfirmed | Router does NOT apply `router.use(authenticate)` — P0 risk |
| `POST /api/github-pr` (webhook) | None | HMAC signature verification (when enabled) |

### 2.3 Rate Limiting — ACTUAL STATE

**Rate limiting is effectively disabled.** Two middleware files exist with correct implementations but zero routes apply them.

| Limiter | Defined In | Status |
|---------|-----------|--------|
| `createRateLimiter()` | `middleware/rateLimiter.ts` | Imported in `validate.ts`, never instantiated |
| `createBurstLimiter()` | `middleware/rateLimiter.ts` | Imported in `validate.ts`, never instantiated |
| `freeUserRateLimit` | `middleware/rateLimit.ts` | Defined, never applied |
| `proUserRateLimit` | `middleware/rateLimit.ts` | Defined, never applied |
| `ipRateLimit` | `middleware/rateLimit.ts` | Defined, never applied |
| `globalRateLimit` | `middleware/rateLimit.ts` | Defined, never applied |

---

## 3. Security Controls

### 3.1 HTTP Security Headers

- `helmet()` applied globally in `server.ts` — sets CSP, HSTS, X-Frame-Options, X-Content-Type-Options, etc.
- Status: **IMPLEMENTED**

### 3.2 CORS

- Config: `{ origin: config.api.corsOrigins, credentials: true }`
- `corsOrigins` comes from `CORS_ORIGINS` env var (comma-separated)
- **CRITICAL BUG**: When `CORS_ORIGINS` is unset, `parseCorsOrigins()` returns `[]`. Passing `{ origin: [] }` to the `cors` package causes it to **reflect any Origin header** — equivalent to `Access-Control-Allow-Origin: *` with `credentials: true`. This is the most dangerous CORS configuration.
- File: `apps/api/src/config/index.ts:31-34`, `server.ts:37-40`

### 3.3 Input Validation

- Zod schemas via `validateRequest()` middleware on most routes
- File path traversal defense: `safeReadTextFile()` in `routes/validate.ts:60-96` checks paths against workspace root
- **NOT validated**: `POST /validate/discover` (unauthenticated + no schema on `workspaceRoot`), WebSocket `jobId` lengths, PesaPal `orderTrackingId` format

### 3.4 Error Handling

- Stack traces gated behind `NODE_ENV === 'development'` — correct
- Error shape: `{ success: false, error: { code, message, details? } }`
- Zod validation errors: field-level details computed but discarded — clients receive only generic "Validation failed" message

---

## 4. All Security Findings

### P0 — Production Blockers (14 findings)

| ID | Title | File:Line | Fix |
|----|-------|-----------|-----|
| SEC-P0-01 | PesaPal IPN has no auth/signature | `routes/plan.ts:170` | Switch to PesaPal POST IPN with `pesapalSignature`; add IP allowlist |
| SEC-P0-02 | `GITHUB_WEBHOOK_SKIP_VERIFY` not blocked in production | `integrations/github-pr-review/webhook-router.ts:101` | Throw at startup if `SKIP_VERIFY=true` && `NODE_ENV=production` |
| SEC-P0-03 | Legacy plaintext API keys stored + actively queried | `middleware/auth.ts:49`, `models/User.ts:68` | Migrate to hashed keys; remove plaintext `$or` branch |
| SEC-P0-04 | WebSocket API key auth accepts any string | `websocket/index.ts:32-36` | Perform DB hash-and-lookup before accepting socket |
| SEC-P0-05 | JWT secret falls back to known plaintext default | `config/index.ts:53` | Throw unconditionally if `JWT_SECRET` unset |
| SEC-P0-06 | CORS empty array reflects all origins with credentials | `config/index.ts:31`, `server.ts:37` | Throw at startup if `CORS_ORIGINS` unset in production |
| SEC-P0-07 | Plaintext BYOK API keys in `modelproviders` collection | `models/ModelProvider.ts:34` | Encrypt with AES-256-GCM before write; decrypt server-side |
| SEC-P0-08 | Plaintext email OTP in `users` collection | `models/User.ts:82` | SHA-256 hash the OTP before storing |
| SEC-P0-09 | Autofix `workspaceRoot` no sandbox validation | `integrations/autofix/router.ts:64-66` | Validate path is within allowed base dir; reject path traversal |
| SEC-P0-10 | Tokens in URL on OAuth callback | `dashboard/app/login/success/page.tsx:22-27` | Use opaque exchange code; set httpOnly cookies; redirect without tokens in URL |
| SEC-P0-11 | `POST /validate/discover` unauthenticated filesystem scan | `routes/validate.ts:297` | Add `authenticate` middleware; add path containment check |
| SEC-P0-12 | Stream session status + delete unauthenticated | `routes/validate.ts:1047, 1150` | Add `authenticate` + ownership check to both routes |
| SEC-P0-13 | No rate limiting on login/register/token endpoints | `routes/auth.ts` (all) | Apply `ipRateLimit` from `middleware/rateLimit.ts` |
| SEC-P0-14 | `API_KEY_HASH_SECRET` fallback to known plaintext | `utils/crypto.ts:3` | Throw if `API_KEY_HASH_SECRET` unset; remove fallback string |

### P1 — Fix Before Launch (9 findings)

| ID | Title | File:Line | Fix |
|----|-------|-----------|-----|
| SEC-P1-01 | No refresh token rotation (7d window) | `routes/auth.ts:277` | Issue new refresh token and invalidate old on each use |
| SEC-P1-02 | No rate limiting on any route in practice | `routes/validate.ts:9` | Instantiate and apply `createRateLimiter()` and `createBurstLimiter()` |
| SEC-P1-03 | Dashboard auth catch redirects to /dashboard not /login | `dashboard/src/middleware.ts:55-60` | Change catch block redirect to `/login?next=<path>` |
| SEC-P1-04 | Email verification code uses `Math.random()` | `routes/auth.ts:57,182,215` | Replace with `crypto.randomInt(100000, 1000000)` |
| SEC-P1-05 | TOCTOU in abuse protection: check and register non-atomic | `middleware/abuseProtection.ts:28-53` | Use existing `checkAndRegisterDevice()` atomic method |
| SEC-P1-06 | JWT in query param logged to access logs | `middleware/auth.ts:32-37` | Remove `?token=` path; use `Authorization: Bearer` header only |
| SEC-P1-07 | `MONGODB_URI` falls back to localhost in production | `config/index.ts:16-18` | Throw if `MONGODB_URI` unset in production |
| SEC-P1-08 | `NEXT_PUBLIC_API_KEY` falls back to `'dashboard-key'` | `dashboard/src/lib/api-config.ts:10` | Throw at startup; remove hardcoded fallback |
| SEC-P1-09 | Admin password printed to stdout in create-admin script | `scripts/create-admin.ts:83` | Remove `console.log` of password; accept password via env or stdin |

### P2 — Technical Debt (5 findings)

| ID | Title | File:Line |
|----|-------|-----------|
| SEC-P2-01 | Refresh endpoint skips account status check | `routes/auth.ts:321` |
| SEC-P2-02 | Dead rate-limiter imports in validate.ts | `routes/validate.ts:9` |
| SEC-P2-03 | ConfigurationManager.getAll() exposes legacy apiKey | `extensions/vscode/src/config/ConfigurationManager.ts:28` |
| SEC-P2-04 | Zod validation error details discarded | `middleware/validation.ts:17` |
| SEC-P2-05 | Token snippet logged on auth failure (first/last 10 chars) | `middleware/auth.ts:124-128` |

---

## 5. Security Gaps (Missing Controls)

| Gap | Description |
|----|-------------|
| No password reset | No `/auth/forgot-password` or `/auth/reset-password` endpoints |
| No token revocation | No JWT blocklist; stolen tokens valid until expiry |
| No MFA | No multi-factor authentication |
| No audit log | No record of who did what (plan changes, admin actions, API key creation) |
| No secrets manager | All credentials via environment variables; no HashiCorp Vault, AWS Secrets Manager, etc. |
| No CSP nonce | `helmet()` sets default CSP but no nonce/hash for inline scripts |
| No SSRF protection | Outbound HTTP calls to PesaPal, AI providers with no URL validation |
| Card data in transit | PesaPal card payload passes through API server — expands PCI scope |
