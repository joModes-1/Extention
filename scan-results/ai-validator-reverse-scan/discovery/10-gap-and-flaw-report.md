# Phase 10 — Gap Analysis & Master Flaw Report

**Project:** AI Validator (Villa Code)
**Generated:** 2026-06-12
**Synthesized from:** Discovery phases 01–09
**Analyst:** Senior Architect Reverse-Scan

---

## Table of Contents

- [Section A: Documentation Gaps](#section-a-documentation-gaps)
- [Section B: Feature Gaps](#section-b-feature-gaps)
- [Section C: Security Findings](#section-c-security-findings)
- [Section D: Data Integrity Findings](#section-d-data-integrity-findings)
- [Section E: API Findings](#section-e-api-findings)
- [Section F: Test Coverage Gaps](#section-f-test-coverage-gaps)
- [Section G: Prioritized Action Plan](#section-g-prioritized-action-plan)
- [Section H: Final Documentation Build Plan](#section-h-final-documentation-build-plan)

---

## Section A: Documentation Gaps

Status legend: **EXISTS** = confirmed file found on disk / **MISSING** = no file found / **PARTIAL** = file exists but materially incomplete

| Document | Status | Evidence | Source |
|---|---|---|---|
| **PRD** (Product Requirements Document) | MISSING | No PRD file found at any path | Phase 01 — no file in docs/ |
| **Architecture Doc** | EXISTS (PARTIAL) | `VILLA_ARCHITECTURE.md` at repo root and `docs/architecture.md`; content is authoritative for deployment topology but omits payment flows, privacy architecture, and autofix integration in detail | Phase 01 §2 |
| **API Spec** (OpenAPI / Swagger) | MISSING | No `openapi.yaml`, no `swagger.json`, no auto-generated spec. `docs/api-reference` page exists in the dashboard but is a static HTML page, not a machine-readable spec | Phase 04 intro |
| **Database Design Doc** | MISSING | Schema is entirely inferred from Mongoose models; no ERD, no migration plan, no index rationale document | Phase 02 intro |
| **Domain Model** | MISSING | No domain model document. Relationship map inferred from FK fields in models | Phase 02 §Relationship Map |
| **Auth Spec** | MISSING | No formal auth specification. JWT flows, token expiry, device binding, and BYOK key flows are documented only in code comments | Phase 03 intro |
| **Integration Guide** | MISSING | No guide for integrating third-party validators or extending the plugin SDK | Phase 07; Phase 05 §27 |
| **Operations Runbook** | MISSING | `SETUP_GUIDE.md` covers local dev startup only; no runbook for production operations (scaling workers, draining queue, failover) | Phase 01 §7 |
| **Deployment Guide** | EXISTS (PARTIAL) | `SETUP_GUIDE.md` and deployment configs (`render.yaml`, `railway.toml`, `netlify.toml`) exist but contain errors and contradictions (wrong port defaults, wrong branch name on Render, pnpm vs npm mismatch in CI) | Phase 01 §7 |
| **Monitoring Guide** | EXISTS (PARTIAL) | `monitoring/prometheus.yml` and `monitoring/alerts/application.yml` exist but alert rules reference BullMQ metrics that will never fire (implementation uses Agenda) | Phase 01 §10 |
| **Incident Response** | MISSING | No incident response playbook | Not found in any phase |
| **SLA** | MISSING | No service level agreement document | Not found in any phase |
| **User Roles** | EXISTS (PARTIAL) | `UserRole` enum (`user`, `admin`, `enterprise`) and `UserPlan` enum (`free`, `pro`, `team`, `enterprise`) documented in code; no formal roles matrix | Phase 03 §5; Phase 02 §1 |
| **Test Strategy** | MISSING | No test strategy document; CI workflow exists but is entirely non-functional | Phase 09 §1 |
| **Test Results** | MISSING | No test result artifacts; CI has never successfully run | Phase 09 §1 |
| **Security Policy** | MISSING | No `SECURITY.md` or security policy document | Phase 08 intro |
| **Privacy Policy** | MISSING | No privacy policy document. The product markets itself as "privacy-focused" but the code silently overrides `local-only` privacy mode to `third-party-allowed` | Phase 05 §19 |
| **GDPR Compliance Doc** | MISSING | No GDPR compliance document, DPA, or data flow map | Phase 05 §19; Phase 07 §5 |
| **Rate Limits Doc** | MISSING | Rate limits defined in code (`config/plans.ts`) but no public-facing documentation | Phase 03 §6 |
| **Error Codes Reference** | MISSING | No error code registry. Error codes exist as string literals in routes (e.g., `INVALID_CREDENTIALS`, `QUOTA_EXCEEDED`) but are not enumerated anywhere | Phase 04 §4 |
| **SDK Documentation** | MISSING | `packages/validator-sdk` has no docs beyond TypeScript type definitions | Phase 05 §27 |
| **Extension Store Listing** | EXISTS (PARTIAL) | Extension `package.json` has marketplace metadata; 13 `.vsix` binaries committed to repo; no store copy / description separate from package.json | Phase 01 §4 |
| **Changelog** | MISSING | No `CHANGELOG.md` file; 13 VSIX binaries span versions 1.1.3–1.6.2 with no release notes | Phase 01 §4 |
| **Support Guide** | MISSING | No support guide; `support@afya.ai` email appears in dashboard UI but no escalation or troubleshooting procedures | Phase 06 §8 |
| **Onboarding Guide** | EXISTS (PARTIAL) | `SETUP_GUIDE.md` exists but documents BullMQ/Redis (replaced by Agenda/MongoDB), wrong port defaults, and uses `npm` instead of `pnpm` | Phase 01 §10 |
| **Contributing Guide** | MISSING | No `CONTRIBUTING.md` file | Phase 01 |

**Summary:** 3 EXISTS (all partial), 4 PARTIAL, 19 MISSING out of 26 standard documents.

---

## Section B: Feature Gaps

Features that are referenced in code, documentation, or UI but are incomplete, stubbed, or non-functional.

### B-1. Rate Limiting — Infrastructure Exists, Nothing Applied
**Status:** Partial (dead code)
**Source:** Phase 03 §6; Phase 08 §7
Two rate-limit middleware files exist and define functional limiters, but zero routes apply any rate limiter. `createRateLimiter` and `createBurstLimiter` are imported in `validate.ts` but a comment explicitly disables them. Login, registration, and all validation endpoints are unprotected against brute force or abuse.
**Missing:** Application of existing middleware to routes.

### B-2. AI Reasoning Layer — Fully Stubbed
**Status:** Dead code
**Source:** Phase 05 §22
`NormalizationService.normalizeAndBuildGraph()` always returns `{ symbol: 'placeholder_symbol' }` and a static empty graph. `AIReasoningService.reason()` applies three rules, two of which can never fire (rules inspect `graph.symbols` and `graph.hasDirectDbAccessFromApi`, both always empty/falsy). The reasoning layer contributes nothing to results.
**Missing:** Real implementation connecting the normalization output to actual rule evaluation.

### B-3. BillingService — In-Memory Stub, Not a Real Billing System
**Status:** Stub only
**Source:** Phase 05 §2
`BillingService` holds all subscription and usage data in `Map` objects. Data is lost on restart. The `processPayment()` method logs and returns `true` without calling any payment processor. It runs in parallel with `CreditService` (the real persistence layer), creating a split-brain architecture.
**Missing:** Persistence layer; integration with PesaPalService and CreditService; MongoDB subscription model.

### B-4. Analytics Service — In-Memory, getTrendData Not Implemented
**Status:** Partial (in-memory only + stub method)
**Source:** Phase 05 §3
`AnalyticsService` stores all data in-memory. `getTrendData()` always returns `{ data: [] }`. CSV export returns a hardcoded string. Fix-rate calculation in `getTopRecurringIssues` uses incorrect running-average math.
**Missing:** Persistence; trend data implementation; correct fix-rate calculation.

### B-5. ChangeAnalyzer — Always Returns "meaningful change"
**Status:** Placeholder
**Source:** Phase 05 §17
`ChangeAnalyzer.analyze()` reads the file but unconditionally returns `{ isMeaningful: true, changeType: 'unknown' }`. Never implemented.
**Missing:** Diff analysis logic.

### B-6. Quick Fix Providers — Implemented but Never Registered
**Status:** Dead code
**Source:** Phase 06 §15
`QuickFixProvider`, `CodeActionProvider`, `FixCodeActionProvider`, `FixCodeLensProvider`, `HoverProvider`, `InlineCodeLensProvider`, and `InlineDiffProvider` all exist with implementations but are not registered in `extension.ts`. Comment explicitly says "read-only validation mode."
**Missing:** Registration in `activate()`.

### B-7. Autofix Pipeline — Three Active Bugs Preventing File Writes
**Status:** Broken in production
**Source:** Phase 07 §5 (Known Bugs)
Three documented bugs cause Cline to apply a fix and then revert it 3.5 seconds later: (1) workspace path cleared inside `initTask`, (2) `FileEditProvider.saveDocument()` returns false for empty strings, (3) `DiffViewProvider.saveChanges()` ignores `saveDocument()` return value. The feature exists end-to-end but does not produce durable changes.
**Missing:** Three specific code fixes plus a bundle rebuild.

### B-8. Email Notifications — Missing Transactional Emails
**Status:** Partial (only 2 of ~5 needed templates exist)
**Source:** Phase 07 §2
Only `sendVerificationCode` and `sendIssueReport` exist. Missing: welcome email, plan upgrade confirmation, payment receipt, and password reset email.
**Missing:** Template implementation and trigger points.

### B-9. Redis Caching — Replaced but Not Properly Substituted
**Status:** Removed without equivalent replacement
**Source:** Phase 07 §7
Redis was intentionally removed. `ValidationCache` and rate limiter both contain comments saying "use Redis in production" — but they were never replaced with Redis-backed alternatives. In-memory caches are not shared across processes and are lost on restart.
**Missing:** Redis re-integration or a proper shared cache layer.

### B-10. Validator Plugin System — Only Claude Validator Active
**Status:** Partial (other plugins load but are filtered out)
**Source:** Phase 05 §24
`validators/index.ts` has a hardcoded allowlist filtering to only `claude`/`anthropic-claude` variants. ESLint, TypeScript, tree-sitter, and dependency-cruiser validators are loaded but silently skipped. This is labelled "MVP restriction" in code.
**Missing:** Removing the allowlist filter or making it configuration-driven.

### B-11. Workspace Graph Manager — Breaks on Multiple Workspaces
**Status:** Logic defect (singleton ignores root param after first call)
**Source:** Phase 05 §16
`getWorkspaceGraphManager(workspaceRoot)` returns the singleton created with the first call's `workspaceRoot` for all subsequent calls, regardless of the parameter. Multi-workspace and multi-user scenarios share one graph.
**Missing:** Per-workspace instance management.

### B-12. Notifications Dashboard Page — Stub
**Status:** Placeholder
**Source:** Phase 06 §1
`/notifications` page renders "Coming soon" with no functionality and no auth enforcement beyond cookie existence check.
**Missing:** Implementation.

### B-13. Real Streaming — Fake Token Drip
**Status:** Architecture defect
**Source:** Phase 05 §11
`StreamingService.streamAIResponse()` computes the full AI response first, then drips it character by character at 50ms intervals. This is not real token streaming from the AI provider. No latency or user experience benefit over synchronous delivery.
**Missing:** Real streaming API integration (Anthropic streaming, OpenAI streaming).

---

## Section C: Security Findings

All security findings from all phases, de-duplicated, sorted P0 to P2. Each finding includes file:line, category, source discovery file.

---

### P0 Security Findings

---

#### [SEC-P0-01] PesaPal IPN Endpoint Has No Authentication or Signature Verification
**File:** `apps/api/src/routes/plan.ts:170`
**Category:** Payment Security / Authentication
**Source:** Phase 08 §9 (F-01); Phase 07 §10; Phase 04 §18
**Finding:** `GET /api/v1/plan/ipn` accepts `orderTrackingId` from a querystring with no HMAC signature, no IP allowlist, no auth token, and no shared secret. PesaPal GET-type IPN callbacks carry no signature. An attacker who initiates a real payment (obtaining a valid `orderTrackingId`) can then fire the IPN before payment completes and race the `paidAt` guard.
**Impact:** Fraudulent plan upgrades; revenue loss; plan-upgrade denial for legitimate customers if the guard fires prematurely.
**Fix:** Switch to PesaPal POST-type IPN (which includes `pesapalSignature`). Until then, add IP allowlisting against documented PesaPal IPN source IPs. Add per-`orderTrackingId` rate limiting (max 3 requests per 10 minutes).

---

#### [SEC-P0-02] GITHUB_WEBHOOK_SKIP_VERIFY Not Blocked in Production
**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:101`
**Category:** Webhook Security
**Source:** Phase 08 §9 (F-02); Phase 04 §18; Phase 07 §10
**Finding:** `GITHUB_WEBHOOK_SKIP_VERIFY=true` disables all HMAC verification on GitHub webhook payloads. Only a log warning is emitted — no startup check blocks this in production.
**Impact:** Any attacker knowing the webhook URL can POST arbitrary `pull_request` events, triggering AI reviews and potentially exfiltrating code from installed repositories.
**Fix:**
```typescript
if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true' && process.env.NODE_ENV === 'production') {
  throw new Error('GITHUB_WEBHOOK_SKIP_VERIFY must not be set in production');
}
```
Add at app startup or inside `createWebhookRouter`.

---

#### [SEC-P0-03] Legacy Plaintext API Keys Stored in MongoDB and Actively Queried
**File:** `apps/api/src/middleware/auth.ts:49–55`; `apps/api/src/models/User.ts:68`
**Category:** Secret Management / Authentication
**Source:** Phase 03 §SECURITY FLAGS (F-04); Phase 08 §2
**Finding:** `User.apiKeys: [String]` stores raw API keys in plaintext. `authenticate` middleware queries `{ apiKeys: apiKey }` — a direct plaintext lookup. Any MongoDB read access exposes live API keys.
**Impact:** Mass API key compromise with any DB read access (compromised Atlas credentials, misconfigured backup, future injection vulnerability).
**Fix:** Run migration: hash all existing `apiKeys` entries into `apiKeyHashes` using the HMAC function in `utils/crypto.ts`, then clear the `apiKeys` array. Remove the `{ apiKeys: apiKey }` branch from `auth.ts`. Drop `apiKeys` from the User schema.

---

#### [SEC-P0-04] WebSocket API Key Authentication Accepts Any Arbitrary String
**File:** `apps/api/src/websocket/index.ts:32–36`
**Category:** Authentication Bypass
**Source:** Phase 03 §SECURITY FLAGS (F-05); Phase 08 §2; Phase 04 §15
**Finding:** When authenticating via API key on WebSocket, no database lookup is performed. Any string passed as `apiKey` creates a "successful" connection with a synthetic `userId = "apikey_user_" + first8chars` and `userPlan = 'free'`.
**Impact:** Unauthenticated WebSocket connections masquerade as authenticated users. Real-time features gated on socket authentication are bypassed.
**Fix:** Perform the same hash-and-lookup as `middleware/auth.ts:49–55`. Reject the handshake if the key is not found in `User.apiKeyHashes`.

---

#### [SEC-P0-05] JWT Secret Falls Back to Known Plaintext Default in Non-Production Environments
**File:** `apps/api/src/config/index.ts:53`
**Category:** Secret Management
**Source:** Phase 03 §SECURITY FLAGS (F-01 partial); Phase 08 §5 (F-05)
**Finding:** When `NODE_ENV !== 'production'` and `JWT_SECRET` is unset, the config returns `'development-only-default-secret-min-32-chars-long'` — a string committed to git. Staging, CI, and misconfigured deployments can issue tokens signed with this known secret.
**Impact:** Complete authentication bypass — anyone can forge valid JWTs for any user including admins.
**Fix:** Require `JWT_SECRET` unconditionally:
```typescript
jwtSecret: process.env.JWT_SECRET ?? (() => { throw new Error('JWT_SECRET is required'); })()
```

---

#### [SEC-P0-06] CORS Empty Array Reflects All Origins with Credentials Enabled
**File:** `apps/api/src/config/index.ts:31–34`; `apps/api/src/server.ts:37–40`
**Category:** CORS Misconfiguration
**Source:** Phase 08 §8 (F-08)
**Finding:** When `CORS_ORIGINS` is unset in production, `parseCorsOrigins()` returns `[]`. Passing `{ origin: [], credentials: true }` to `cors()` causes it to reflect any incoming `Origin` header — equivalent to `Access-Control-Allow-Origin: *` with credentials enabled, the most dangerous CORS configuration.
**Impact:** Any website can make credentialed cross-origin requests to the API, reading auth cookies and JWTs.
**Fix:** Replace the empty-array default with a startup error in production, or use `false` (deny all) instead of `[]`:
```typescript
if (env === 'production' && !process.env.CORS_ORIGINS) {
  throw new Error('CORS_ORIGINS must be configured in production');
}
```

---

#### [SEC-P0-07] Plaintext BYOK API Keys Stored in MongoDB `modelproviders` Collection
**File:** `apps/api/src/models/ModelProvider.ts:34`; `apps/api/src/routes/modelProviders.ts:254`
**Category:** Secret Management / Data Exposure
**Source:** Phase 02 §7 (P0 flag); Phase 04 §18
**Finding:** `ModelProvider.apiKey` stores user-supplied OpenAI, Anthropic, Google, Azure, and OpenRouter API keys as plaintext strings. The `GET /api/v1/model-providers` endpoint returns these keys in plaintext to the browser.
**Impact:** MongoDB breach, misconfigured Atlas, or compromised backup exposes all users' third-party AI API credentials. Attacker can run up arbitrary costs against users' provider accounts.
**Fix:** Encrypt API keys at rest using AES-256-GCM with a KMS-managed key before write. Decrypt server-side only when needed for AI calls. Return only masked keys (last 4 chars) in GET responses.

---

#### [SEC-P0-08] Plaintext Email Verification OTP Stored in `users` Collection
**File:** `apps/api/src/models/User.ts:82`
**Category:** Secret Management
**Source:** Phase 02 §Flags (P0 flag)
**Finding:** `emailVerificationCode` stored as plaintext string. Any `users` collection exfiltration yields valid OTPs for account takeover.
**Impact:** Account takeover via OTP replay without email access.
**Fix:** Hash OTP with SHA-256 before storing. Compare hash of submitted code against stored hash on verification.

---

#### [SEC-P0-09] Autofix `workspaceRoot` Accepted Without Sandbox Validation
**File:** `apps/api/src/integrations/autofix/router.ts:64–66`
**Category:** Path Traversal / Arbitrary Write
**Source:** Phase 07 §10; Phase 04 §18
**Finding:** `workspaceRoot` is accepted from the HTTP request body and `path.resolve()`d with no restriction on which directories are accessible. Cline is granted write access to this path with `yoloModeToggled=true` (all file edits auto-approved, no human confirmation).
**Impact:** Authenticated user can supply any path (`/etc`, `/`, the API source directory) and Cline will attempt to edit files there — arbitrary file write on the server.
**Fix:** Validate that `resolvedRoot` falls within a configured allowed base directory. Reject requests where `resolvedRoot` does not start with the allowed prefix. Consider running Cline in a sandboxed subprocess with filesystem restrictions.

---

#### [SEC-P0-10] Tokens Passed in URL on IDE OAuth Callback
**File:** `apps/dashboard/src/app/login/success/page.tsx:22–27`; `apps/dashboard/src/app/login/page.tsx:86`; `apps/dashboard/src/app/signup/page.tsx:75`
**Category:** Token Exposure
**Source:** Phase 06 §Findings (F01)
**Finding:** On successful IDE OAuth login, `accessToken` and `refreshToken` are appended as plaintext URL query parameters to `/login/success?...&accessToken=JWT&refreshToken=JWT`. Tokens appear in browser history, server access logs, CDN logs, and referrer headers.
**Impact:** Any token logged in access logs can be replayed for full account impersonation.
**Fix:** Use a short-lived opaque exchange code. After login, POST tokens to a secure endpoint that sets httpOnly cookies, then redirect without tokens in the URL.

---

#### [SEC-P0-11] `POST /api/v1/validate/discover` Is Unauthenticated — Filesystem Enumeration
**File:** `apps/api/src/routes/validate.ts:297`
**Category:** Authorization / Information Disclosure
**Source:** Phase 04 §18 (P0 flag); Phase 08 §3
**Finding:** The discovery endpoint accepts an arbitrary `workspaceRoot` and scans the server filesystem, returning file paths, line counts, sizes, and language breakdown — with no `authenticate` middleware.
**Impact:** Unauthenticated filesystem enumeration; reconnaissance for path traversal attacks.
**Fix:** Add `authenticate` as first middleware. Apply `isSubPath` containment check to `workspaceRoot`.

---

#### [SEC-P0-12] Stream Session Status and Delete Endpoints Are Unauthenticated
**File:** `apps/api/src/routes/validate.ts:1047` (status); `:1150` (delete)
**Category:** Authorization
**Source:** Phase 04 §18 (two P0 flags); Phase 08 §3
**Finding:** `GET /validate/stream/:sessionId/status` and `DELETE /validate/stream/:sessionId` have no `authenticate` middleware. Any caller who guesses a `sessionId` can read partial validation results or cancel another user's session.
**Impact:** Information disclosure of validation output; denial of service against active sessions.
**Fix:** Add `authenticate` and ownership check (`req.user.id === session.userId`) to both routes.

---

#### [SEC-P0-13] No Rate Limiting on Login, Register, or Token Endpoints
**File:** `apps/api/src/routes/auth.ts` (all routes)
**Category:** Brute Force / DoS
**Source:** Phase 03 §SECURITY FLAGS (F-02); Phase 08 §7 (F-04); Phase 04 §18
**Finding:** `POST /auth/login`, `POST /auth/register`, `POST /auth/refresh`, `POST /auth/verify-email`, `POST /auth/resend-verification`, and `POST /auth/change-password` have zero rate limiting. The rate-limit infrastructure exists but is not applied.
**Impact:** Unlimited brute-force attacks on login; credential stuffing; OTP enumeration (900K possibilities in under 15 minutes); email bombing via resend-verification.
**Fix:** Apply `ipRateLimit` from `middleware/rateLimit.ts` (60 req/min) as a minimum. Add stricter per-email limiter (5 attempts/15 min) to login and verify-email specifically.

---

#### [SEC-P0-14] `API_KEY_HASH_SECRET` Falls Back to Known Plaintext Default
**File:** `apps/api/src/utils/crypto.ts:3`
**Category:** Secret Management
**Source:** Phase 08 §5 (F-11); Phase 03 §SECURITY FLAGS (F-01)
**Finding:** `API_KEY_HASH_SECRET` falls back through `JWT_SECRET` to `'default-secret-change-in-production'`. All HMAC-hashed API keys produced with this fallback are reversible by anyone who knows the string.
**Impact:** API key hashes are preimage-attackable if server ran without the env var set.
**Fix:** Require `API_KEY_HASH_SECRET` unconditionally at startup. Never share secrets between JWT signing and API key HMAC.

---

#### [SEC-P0-15] Autofix Snapshot Store Writes Source Code to World-Readable tmpdir
**File:** `apps/api/src/integrations/autofix/snapshot-store.ts:6`
**Category:** Data Exposure
**Source:** Phase 07 §10
**Finding:** `SNAPSHOTS_FILE = path.join(os.tmpdir(), 'villa-autofix-snapshots.json')` writes full file contents to `/tmp` (mode 1777 on Linux) — readable by all local users on the same host.
**Impact:** Other local processes or users on the same server can read proprietary source code from any user's autofix session.
**Fix:** Write to a path under `process.env.HOME + '/.villa-autofix/'` with mode `0o700`, or keep snapshots in memory only.

---

#### [SEC-P0-16] `NEXT_PUBLIC_API_URL` Used as Fallback for Server-Side Backend URL
**File:** `apps/dashboard/src/app/api/auth/login/route.ts:3` and five other route files
**Category:** Information Disclosure / Configuration
**Source:** Phase 06 §Findings (F03)
**Finding:** Server-side Next.js route handlers fall back to `process.env.NEXT_PUBLIC_API_URL` when `API_URL` is unset. `NEXT_PUBLIC_*` variables are embedded in the client-side bundle by Next.js, exposing the internal API URL to all visitors.
**Impact:** Internal API URL leaks to the public client bundle; server-to-server calls may use the wrong URL.
**Fix:** Use only `process.env.API_URL` (no `NEXT_PUBLIC_` prefix) in all server-side route handlers. Throw at startup if `API_URL` is not set.

---

#### [SEC-P0-17] Autofix Singleton Controller — No Per-User Isolation
**File:** `apps/api/src/integrations/autofix/cline-engine.ts:28–31`
**Category:** Data Isolation / Multi-User Security
**Source:** Phase 07 §10
**Finding:** `_controller` is a module-level singleton. Concurrent autofix requests from different users share one controller. The second user's `initTask()` overwrites `controller.task`, causing the first user's status polls to see the second user's task.
**Impact:** Task state cross-contamination between users; potential for one user's file to be edited by another user's autofix prompt.
**Fix:** Use a `Map<taskId, Controller>` to maintain per-task (or per-user) controller instances.

---

### P1 Security Findings

---

#### [SEC-P1-01] Email Verification Code Uses `Math.random()` (Not Cryptographically Secure)
**File:** `apps/api/src/routes/auth.ts:57,182,215`
**Category:** Cryptography
**Source:** Phase 03 §SECURITY FLAGS (F-09); Phase 08 §12 (F-12)
**Finding:** 6-digit OTP generated with `Math.floor(100000 + Math.random() * 900000)`. V8's XorShift128+ PRNG is predictable given two observed values.
**Impact:** Predictable OTP enables account takeover after observing two codes; also brute-forceable (900K values) given no rate limit.
**Fix:** Replace with `crypto.randomInt(100000, 1000000).toString()`.

---

#### [SEC-P1-02] No Refresh Token Rotation; 7-Day Refresh Tokens Not Revocable
**File:** `apps/api/src/routes/auth.ts:277`
**Category:** Session Management
**Source:** Phase 03 §SECURITY FLAGS (F-06); Phase 08 §14 (F-19)
**Finding:** Refresh tokens are 7-day JWTs with no revocation list. Stolen refresh tokens remain valid for their full lifetime. Password change does not invalidate existing tokens.
**Impact:** Stolen refresh token = 7 days of persistent access.
**Fix:** Implement token version counter in `User` model. Embed version in JWT. Increment on logout or password change. Verify version on refresh.

---

#### [SEC-P1-03] TOCTOU Race in Abuse Protection (Check and Register Are Non-Atomic)
**File:** `apps/api/src/middleware/abuseProtection.ts:28–53`; `apps/api/src/services/AbuseProtectionService.ts:37–91`
**Category:** Race Condition
**Source:** Phase 03 §SECURITY FLAGS (F-10)
**Finding:** `checkAbuse()` and `registerDevice()` are two separate operations. An atomic `checkAndRegisterDevice()` method exists but is not used. Concurrent requests can both pass the device-count check and both register, exceeding the 5-device limit.
**Fix:** Replace the separate calls with `AbuseProtectionService.checkAndRegisterDevice()` in `abuseProtectionMiddleware`.

---

#### [SEC-P1-04] Dashboard Middleware Redirects to `/dashboard` on API Error for Admin Routes
**File:** `apps/dashboard/src/middleware.ts:55–60`
**Category:** Session Management
**Source:** Phase 03 §SECURITY FLAGS (F-08); Phase 06 §2
**Finding:** In the `catch` block for admin role check, the user is redirected to `/dashboard` instead of `/login`. An unauthenticated user who triggers a network error could reach `/dashboard` with a stale cookie.
**Fix:** Redirect to `/login?next=<pathname>` in the catch block, not `/dashboard`.

---

#### [SEC-P1-05] GitHub Webhook HMAC Computed Against Re-Serialized Body (rawBody Never Set)
**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:90–93`
**Category:** Webhook Security
**Source:** Phase 08 §9 (F-03)
**Finding:** `express.json()` in `server.ts` has no `verify` callback. `req.rawBody` is always `undefined`. HMAC is computed against `JSON.stringify(req.body)` — re-serialized bytes — which may differ from GitHub's original payload.
**Fix:** Add a `verify` callback to `express.json()` for the webhook route to preserve raw bytes. Or: `app.use('/api/github-pr/webhook', express.raw({ type: 'application/json' }))` before the JSON middleware.

---

#### [SEC-P1-06] `POST /api/v1/model-providers/test-debug` Has No Input Validation
**File:** `apps/api/src/routes/modelProviders.ts:212`
**Category:** Security / API
**Source:** Phase 04 §18
**Finding:** Debug endpoint accepts unvalidated `{ apiKey, model }`, passes the key to Anthropic, and returns the full raw response (headers + body) to the caller.
**Fix:** Remove in production (add `if (process.env.NODE_ENV === 'production') return 404`), or gate behind `requireAdmin`.

---

#### [SEC-P1-07] No Rate Limiting on API Key Generation
**File:** `apps/api/src/routes/auth.ts:558`
**Category:** Resource Abuse
**Source:** Phase 04 §18
**Finding:** Authenticated users can generate unlimited API keys with no rate limit. Old keys are not revoked on new key generation.
**Fix:** Limit to max 5 keys per user. Add `DELETE /auth/api-key/:keyId` to revoke individual keys. Rate-limit the generation endpoint.

---

#### [SEC-P1-08] PesaPal IPN TOCTOU — Concurrent IPN Deliveries Can Both Pass paidAt Guard
**File:** `apps/api/src/routes/plan.ts:185–191`
**Category:** Payment Integrity / Race Condition
**Source:** Phase 07 §10 (P0 flag); Phase 04 §18
**Finding:** `findOne({ orderTrackingId, paidAt: { $exists: false } })` then `pending.paidAt = new Date()` and `pending.save()` are two operations. Two concurrent IPN deliveries can both pass `findOne` before either sets `paidAt`.
**Fix:** Replace find+update with atomic `findOneAndUpdate({ orderTrackingId, paidAt: null }, { $set: { paidAt: new Date() } })`. Only proceed with credit/plan upgrade if `modifiedCount === 1`.

---

#### [SEC-P1-09] Plan Verify Endpoint Can Double-Apply Plan Upgrade
**File:** `apps/api/src/routes/plan.ts:228–233`
**Category:** Payment Integrity
**Source:** Phase 04 §18
**Finding:** `GET /api/v1/plan/verify/:orderTrackingId` applies the plan upgrade without checking `pending.paidAt` first, unlike the IPN handler which does check it.
**Fix:** Add `if (pending.paidAt) return { status: 'completed', plan: pending.targetPlan }` before the update block in the verify handler.

---

#### [SEC-P1-10] Autofix Sends Full File Content to Third-Party AI Without Consent Notice
**File:** `apps/api/src/integrations/autofix/router.ts:133–138`
**Category:** Privacy / Data Disclosure
**Source:** Phase 07 §10
**Finding:** Full file content is embedded in the prompt sent to the configured AI model (OpenRouter/Anthropic). Users are not notified their code will be sent to a third-party AI.
**Fix:** Add explicit consent prompt before autofix invocation. Document data flow in privacy policy. Allow BYOK for autofix so users control which provider receives their code.

---

#### [SEC-P1-11] `privacyMode: 'local-only'` Silently Overridden to `'third-party-allowed'`
**File:** `apps/api/src/orchestrator/index.ts` (`buildVillaAiInput` function)
**Category:** Privacy / Consent Violation
**Source:** Phase 05 §19
**Finding:** `effectivePrivacyMode: 'third-party-allowed'` is hardcoded inside `buildVillaAiInput`, ignoring the user's `privacyMode` preference in the request. Code from users who selected `local-only` mode is still sent to third-party AI providers.
**Fix:** Pass `privacyMode` through properly. When `privacyMode === 'local-only'`, skip all remote validators and use only local validators (ESLint, TypeScript).

---

#### [SEC-P1-12] Admin Default Password Hardcoded and Printed to Stdout
**File:** `apps/api/src/scripts/create-admin.ts:19–23,83`
**Category:** Secret Management
**Source:** Phase 08 §6 (F-13); Phase 02 §Flags
**Finding:** `password: 'AdminPass123!'` hardcoded in script; printed to stdout at line 83. Personal email `jomodes777@gmail.com` hardcoded in `reset-credits.ts`.
**Fix:** Remove all hardcoded values. Accept credentials via CLI args or environment variables. Rotate any affected credentials.

---

#### [SEC-P1-13] Raw Card Data (PAN, CVV) Passes Through API Server
**File:** `apps/api/src/services/PesaPalService.ts:146–154`; `apps/api/src/routes/plan.ts:124`
**Category:** PCI DSS / Data Exposure
**Source:** Phase 07 §10
**Finding:** The `card` object with full PAN, CVV, and expiry passes through the API server body before forwarding to PesaPal.
**Fix:** Remove card passthrough. Use PesaPal's hosted checkout or iframe mode to keep card data off the merchant server entirely.

---

#### [SEC-P1-14] HTML in Outbound Email Not Fully Escaped
**File:** `apps/api/src/services/EmailService.ts` (`sendIssueReport`)
**Category:** XSS in Email
**Source:** Phase 05 §7
**Finding:** Only `<` is escaped in the issue report HTML body. Characters `>`, `&`, `"`, `'` are not escaped.
**Fix:** Use a proper HTML escape function (`he.escape()` from the `he` npm package, or a template engine with auto-escaping).

---

#### [SEC-P1-15] Email Addresses Not Redacted Before Sending to AI Provider
**File:** `apps/api/src/orchestrator/index.ts`
**Category:** Privacy / Data Minimization
**Source:** Phase 05 §19
**Finding:** `redactSensitiveData(content, { redactEmails: false, redactPhones: true })` — emails explicitly excluded from redaction. User code containing email addresses is sent to AI providers.
**Fix:** Change to `redactEmails: true`. Update regex if needed to avoid breaking code that uses email strings as test data (apply redaction to string literals only).

---

#### [SEC-P1-16] No Timeout on Any Outbound HTTP Call
**File:** `apps/api/src/services/PesaPalService.ts:29–52`; `apps/api/src/integrations/github-pr-review/github-app-auth.ts:65–76`; `apps/api/src/routes/agent.ts:83–122`
**Category:** DoS / Resource Exhaustion
**Source:** Phase 07 §10
**Finding:** All outbound HTTP calls (PesaPal, GitHub, AI providers) have no timeout. Slow or unresponsive external services hang Express worker threads indefinitely.
**Fix:** Apply `AbortSignal.timeout(ms)` to all `fetch()` calls (Node 18+). For `pesapalFetch`, set `req.setTimeout(15000)`. Recommended: 15s for AI calls, 10s for PesaPal/GitHub auth.

---

#### [SEC-P1-17] Dashboard Register Route Logs User Email to Server Console
**File:** `apps/dashboard/src/app/api/auth/register/route.ts:16`
**Category:** Privacy / PII in Logs
**Source:** Phase 04 §18; Phase 06 §Findings
**Finding:** `console.log('Register attempt:', { email: body.email, organization: body.organization })` logs PII on every registration attempt.
**Fix:** Remove the log statement or gate behind `NODE_ENV !== 'production'`.

---

#### [SEC-P1-18] Real MongoDB Atlas Cluster Hostname in `.env.example`
**File:** `apps/api/.env.example:7`
**Category:** Infrastructure Exposure
**Source:** Phase 01 §10 (P0 flag)
**Finding:** `.env.example` contains `mongodb+srv://joModes:REDACTED@villa-cluster.oiik8cf.mongodb.net/ai_validator` — a real Atlas cluster hostname committed to a public GitHub repository.
**Fix:** Replace the entire URI with a fully generic example (`mongodb+srv://user:password@cluster.mongodb.net/ai_validator`). Rotate the Atlas cluster password immediately.

---

### P2 Security Findings

---

#### [SEC-P2-01] JWT Tokens Appear in Query Parameters for SSE and WebSocket
**File:** `apps/api/src/middleware/auth.ts:32–37`; `apps/api/src/websocket/index.ts:16`
**Category:** Token Exposure
**Source:** Phase 08 §14 (F-14)
**Finding:** `?token=` query parameter accepted for SSE and WebSocket; tokens appear in access logs.
**Fix:** For SSE, use a one-time code or header-only auth. For WebSocket, use `handshake.auth.token` only — remove the query parameter fallback.

---

#### [SEC-P2-02] Email Enumeration via 409 on Registration
**File:** `apps/api/src/routes/auth.ts:53`
**Category:** Information Disclosure
**Source:** Phase 08 §11 (F-15)
**Finding:** `POST /auth/register` returns `409 USER_EXISTS` for duplicate emails — allows email address enumeration.
**Fix:** Return generic 200 response regardless of whether email exists.

---

#### [SEC-P2-03] Health Endpoint Exposes Version and AI Provider Configuration
**File:** `apps/api/src/server.ts:49–56`; `apps/api/src/routes/health.ts:39`
**Category:** Information Disclosure
**Source:** Phase 08 §11; Phase 04 §10
**Finding:** Unauthenticated `/health` endpoint returns `version`, `uptime`, and `claude: true/false` (which provider is configured).
**Fix:** Remove `version` from public health response. Move provider flags to an authenticated `/health/detailed` endpoint.

---

#### [SEC-P2-04] `ConfigurationManager.getAll()` May Expose API Key from Settings
**File:** `extensions/vscode/src/config/ConfigurationManager.ts:28`
**Category:** Secret Management
**Source:** Phase 03 §SECURITY FLAGS (F-13)
**Finding:** `getAll()` returns `apiKey: this.get('apiKey')`. If the migration from settings to SecretStorage has not run, this returns the plaintext key.
**Fix:** Remove `apiKey` (and any key fields) from `getAll()`. Keys must only be read via `SecretsManager.getApiKey()`.

---

#### [SEC-P2-05] Security Diagnostic Tag Incorrectly Maps to `DiagnosticTag.Unnecessary` (Dimmed Style)
**File:** `extensions/vscode/src/diagnostics/DiagnosticsManager.ts:73–75`
**Category:** Logic / UX Security
**Source:** Phase 06 §Findings (F12)
**Finding:** Security issues are assigned `vscode.DiagnosticTag.Unnecessary`, which renders as strikethrough/faded text in the editor — the worst possible presentation for security findings.
**Fix:** Remove the `Unnecessary` tag for security issues; use no tag (solid underline) or a custom decoration.

---

#### [SEC-P2-06] `dashboard-key` Hardcoded Fallback API Key
**File:** `apps/dashboard/src/lib/api-config.ts:10`
**Category:** Secret Management
**Source:** Phase 08 §5; Phase 08 §14 (F-21)
**Finding:** `export const API_KEY = process.env.NEXT_PUBLIC_API_KEY || 'dashboard-key'`. Normalizes hardcoded credentials as an acceptable pattern.
**Fix:** Remove the fallback. Dashboard authentication should use JWT cookies, not API keys.

---

#### [SEC-P2-07] Refresh Endpoint Does Not Check Account Status
**File:** `apps/api/src/routes/auth.ts:321`
**Category:** Authentication
**Source:** Phase 03 §SECURITY FLAGS (F-11)
**Finding:** `/auth/refresh` verifies token signature and `type === 'refresh'` but does not check `user.status !== 'active'`. Disabled accounts can silently regain access via token refresh.
**Fix:** After `User.findById(decoded.sub)`, add `if (user.status !== 'active') throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED')`.

---

#### [SEC-P2-08] In-Memory Rate Limiter Not Shared Across Instances
**File:** `apps/api/src/middleware/rateLimit.ts:10`
**Category:** Rate Limiting / DoS
**Source:** Phase 08 §7 (F-17); Phase 07 §7
**Finding:** `rateLimitStore = new Map<string, RateLimitEntry>()` is process-local. Multiple instances multiply the effective rate limit by instance count.
**Fix:** Replace with Redis-backed store using `rate-limit-redis` adapter for `express-rate-limit`.

---

#### [SEC-P2-09] CLI `execSync` Lacks Input Sanitization for workspaceRoot
**File:** `apps/cli/src/agent/fileScan.ts:58–59`
**Category:** Command Injection
**Source:** Phase 08 §12 (F-20)
**Finding:** `execSync('git diff --name-only HEAD', { cwd: root })` uses shell invocation with user-controlled `root` and no character validation, unlike the API's `execFile` with array args.
**Fix:** Use `execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root })`. Apply the suspicious-character check from `validate.ts:105`.

---

#### [SEC-P2-10] Non-Admin Protected Pages Have No Server-Side JWT Validation
**File:** `apps/dashboard/src/middleware.ts:10–16`
**Category:** Authorization
**Source:** Phase 06 §Findings (F02)
**Finding:** For non-admin routes, middleware only checks that `accessToken` cookie exists. Expired tokens pass through. Server-rendered HTML may partially render before client-side auth check fires.
**Fix:** Decode JWT in middleware (no signature verification needed for redirect purposes) and check `payload.exp > Date.now()/1000` before passing through.

---

---

## Section D: Data Integrity Findings

---

#### [DI-P0-01] Async Validation Double-Bills Credits
**File:** `apps/api/src/middleware/creditCheck.ts` + `apps/worker/src/worker.ts`
**Category:** Financial / DataIntegrity
**Source:** Phase 05 §25 (P0-4); Phase 05 §29
**Finding:** Async validation deducts credits twice: once in `checkCreditsMiddleware` (`reserveAndDeduct`) when the job is enqueued, and again in the worker (`deductActual`) when it completes. The worker does not check whether the route middleware already deducted.
**Impact:** Users are charged double for every async validation job.
**Fix:** Remove the `reserveAndDeduct` call from `checkCreditsMiddleware` for the `/async` path. The worker should be the sole deduction point for async jobs. Or: reserve in middleware, then mark "already reserved" in job data so the worker only deducts the delta.

---

#### [DI-P0-02] `deductActual` Can Drive Credit Balance Below Zero
**File:** `apps/api/src/services/CreditService.ts` (`deductActual`)
**Category:** Financial / DataIntegrity
**Source:** Phase 05 §1 (P0-2)
**Finding:** `Credit.findOneAndUpdate({ userId }, { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } })` has no guard on `creditBalance >= tokensUsed`. Balance can go negative with no floor or recovery path.
**Fix:** Add `{ creditBalance: { $gte: tokensUsed } }` to the filter condition, mirroring `reserveAndDeduct`. Handle the null return (balance would go negative) by logging a warning and treating as zero-out.

---

#### [DI-P0-03] `totalUsed` Reset to Zero on Plan Upgrade — Billing History Destroyed
**File:** `apps/api/src/services/CreditService.ts` (`setPlan`)
**Category:** Financial / Audit Trail
**Source:** Phase 05 §1 (P0-1)
**Finding:** `setPlan()` resets `totalUsed = 0` and `validationsThisMonth = 0` unconditionally on every plan change. Historical billing data is permanently erased.
**Fix:** Do not reset `totalUsed`. Instead, track plan changes in a separate `creditHistory` or `planChangeLog` document. Keep `totalUsed` as a cumulative lifetime counter.

---

#### [DI-P0-04] Two Conflicting Sources of Truth for Plan Limits
**File:** `apps/api/src/services/billingService.ts` vs `apps/api/src/config/plans.ts`
**Category:** DataIntegrity / Architecture
**Source:** Phase 05 §2 (P0-7)
**Finding:** `BillingService` defines plan limits inline (pro: 10,000 validations, $29; enterprise: unlimited, $199). `CreditService` reads from `config/plans.ts`. These two sources will diverge.
**Fix:** Delete the hardcoded limits from `BillingService`. Have it read from `config/plans.ts` (the single source of truth). Alternatively, remove `BillingService` entirely and consolidate into `CreditService`.

---

#### [DI-P0-05] PesaPal `checkout()` Discards `redirectUrl` — Users Cannot Be Redirected to Payment
**File:** `apps/api/src/services/PesaPalService.ts` (`checkout` method)
**Category:** DataIntegrity / Payment Flow
**Source:** Phase 05 §9 (P1-12)
**Finding:** `PesaPalService.checkout()` calls `submitOrder()` which returns `{ orderTrackingId, redirectUrl }`, but only returns `{ orderTrackingId }` to the caller. The `redirectUrl` is silently discarded.
**Fix:** Return `{ orderTrackingId, redirectUrl }` from `checkout()`. The `plan.ts` route currently constructs the payment URL from a template — verify this template matches what PesaPal actually returns.

---

#### [DI-P0-06] PendingPayment TTL (24h) May Delete Records Before Payment Webhook Arrives
**File:** `apps/api/src/models/PendingPayment.ts:29`
**Category:** Payment Integrity
**Source:** Phase 02 §Flags (P1 flag)
**Finding:** `expireAfterSeconds: 86400` (24 hours) on `createdAt`. PesaPal IPN delivery is not guaranteed within 24 hours. If the IPN arrives after TTL expiry, the payment is confirmed by PesaPal but never applied.
**Fix:** Extend TTL to 72 hours (259200 seconds). Implement a reconciliation job that polls PesaPal's `getTransactionStatus` for orders older than 20 hours with `paidAt = null`.

---

#### [DI-P1-01] `lastSeen` Field on DeviceFingerprint Defined in Interface but Missing from Schema
**File:** `apps/api/src/models/DeviceFingerprint.ts:9`
**Category:** DataIntegrity
**Source:** Phase 02 §Flags (P1 flag)
**Finding:** `IDeviceFingerprint` interface declares `lastSeen: Date` but the Mongoose schema has no such field. Any write to `doc.lastSeen` is silently discarded.
**Fix:** Add `lastSeen: { type: Date, default: Date.now }` to `DeviceFingerprintSchema`.

---

#### [DI-P1-02] `fileType` in `validations` Has No Enum Constraint
**File:** `apps/api/src/models/Validation.ts:49`
**Category:** DataIntegrity
**Source:** Phase 02 §Flags (P1 flag)
**Finding:** `fileType: String` accepts any string despite the validation schema enforcing `z.enum(['code', 'text', 'design'])`. Any bypass of the Zod layer persists arbitrary values.
**Fix:** Add `enum: ['code', 'text', 'design']` to the Mongoose schema field.

---

#### [DI-P1-03] `userId` Foreign Keys Stored as String, Not ObjectId
**File:** All models (`User.ts`, `Validation.ts`, `Credit.ts`, `DeviceFingerprint.ts`, `ModelProvider.ts`, `PendingPayment.ts`, `Feedback.ts`)
**Category:** DataIntegrity / Architecture
**Source:** Phase 02 §Flags (P1 flag)
**Finding:** All cross-collection references use `type: String` not `type: Schema.Types.ObjectId, ref: 'ModelName'`. No Mongoose `populate()`, no referential integrity, easy to store malformed IDs.
**Fix:** Migrate all FK fields to `{ type: Schema.Types.ObjectId, ref: 'ModelName' }`. Update all service-layer queries to cast IDs with `new mongoose.Types.ObjectId(userId)`.

---

#### [DI-P1-04] No Unique Constraint on `(userId, provider, name)` in `modelproviders`
**File:** `apps/api/src/models/ModelProvider.ts:53`
**Category:** DataIntegrity
**Source:** Phase 02 §Flags (P1 flag)
**Finding:** Compound index on `{ userId, provider, name }` is explicitly `{ unique: false }`. Duplicate provider configurations are allowed, causing ambiguous key resolution in `findOne`.
**Fix:** Change to `{ unique: true }`.

---

#### [DI-P1-05] No Migration Framework; Two Database Names in Active Use
**File:** `apps/api/src/scripts/upgrade-plan.ts:49`
**Category:** DataIntegrity / Architecture
**Source:** Phase 02 §Maintenance Scripts
**Finding:** The upgrade-plan script searches both `ai_validator` and `villa_db` database names, indicating production data may be split across two databases. No migration framework tracks schema versions.
**Fix:** Audit and consolidate all data into one database name. Adopt `migrate-mongo` or equivalent. Remove `villa_db` references.

---

#### [DI-P1-06] BillingService Is In-Memory Only — Lost on Every Restart
**File:** `apps/api/src/services/billingService.ts`
**Category:** DataIntegrity / Architecture
**Source:** Phase 02 §Flags; Phase 05 §2
**Finding:** All subscription state in `Map` objects. Lost on every restart. `checkLimits()` and `getUsageStats()` return defaults after any restart.
**Fix:** Create a `Subscription` Mongoose model. Persist subscription state to MongoDB. Consolidate with or clearly separate from `CreditService`.

---

#### [DI-P1-07] ValidationCache Eviction Policy Is Insertion-Order, Not LRU
**File:** `apps/api/src/services/ValidationCache.ts`
**Category:** DataIntegrity / Performance
**Source:** Phase 05 §14
**Finding:** When the cache reaches `MAX_CACHE_SIZE = 1000`, the oldest-inserted entry is evicted (first key in Map iteration order), not the least-recently-used entry. Recently-validated content from old sessions gets evicted before stale entries from new sessions.
**Fix:** Implement LRU by maintaining a doubly-linked list alongside the Map, or use the `lru-cache` npm package as a drop-in replacement.

---

#### [DI-P1-08] DiskCache Writes Are Not Atomic — Corrupt Files Possible
**File:** `apps/api/src/services/DiskCache.ts` (`set` method)
**Category:** DataIntegrity
**Source:** Phase 05 §6
**Finding:** `fs.writeFile` is not atomic. A crash during write leaves a partial/corrupt JSON file that subsequent reads silently return as a cache miss (parse error swallowed). The corrupt file remains on disk.
**Fix:** Write to a `.tmp` file first, then `fs.rename()` (atomic on POSIX). On Windows, write to temp and `fs.rename`, which is not guaranteed atomic but reduces the window significantly.

---

#### [DI-P1-09] ValidationCache Is In-Process Only — Not Shared Across API Instances
**File:** `apps/api/src/services/ValidationCache.ts`
**Category:** Architecture / DataIntegrity
**Source:** Phase 05 §14; Phase 07 §7
**Finding:** Process-local `Map` cache. Multiple API instances each maintain independent caches. Identical validations from different pods both hit the AI, doubling costs. File comment: "use Redis in production."
**Fix:** Implement Redis-backed `get`/`set` with `ioredis` and `SETEX`. The async interface is already in place.

---

#### [DI-P1-10] Credit Deduction in Stream Validation Is Fire-and-Forget
**File:** `apps/api/src/services/ValidationStreamManager.ts`
**Category:** Financial / DataIntegrity
**Source:** Phase 05 §15
**Finding:** `CreditService.deductActual(userId, tokensUsed).catch(...)` — MongoDB outage = free validations. AI was called and tokens consumed, but credits are not deducted.
**Fix:** Make deduction synchronous (awaited) before returning file-complete event. If deduction fails, log the failure and retry with exponential backoff before treating as success.

---

#### [DI-P2-01] `timestamp` Field in `feedbacks` Duplicates `createdAt`
**File:** `apps/api/src/models/Feedback.ts:44`
**Category:** DataIntegrity
**Source:** Phase 02 §Flags (P2 flag)
**Finding:** Both `timestamp` and `createdAt` track creation time. They can diverge; analytics using either field may produce different results.
**Fix:** Remove `timestamp` field. Update all queries and indexes to use `createdAt`.

---

#### [DI-P2-02] Non-Cache Validation Records Have No TTL — Unbounded Collection Growth
**File:** `apps/api/src/models/Validation.ts`
**Category:** DataIntegrity / Architecture
**Source:** Phase 02 §Flags (P2 flag)
**Finding:** Pre-save hook only sets `expiresAt` for `cacheHit = true` documents. Non-cache validations accumulate indefinitely. `ValidationResult` records have no TTL at all.
**Fix:** Define a retention policy (e.g., 90 days). Set `expiresAt` for all validation documents. Add TTL index to `ValidationResult` collection.

---

#### [DI-P2-03] Workspace Graph Singleton Ignores Root Parameter After First Call
**File:** `apps/api/src/services/WorkspaceGraphManager.ts`
**Category:** DataIntegrity / Logic
**Source:** Phase 05 §16
**Finding:** `getWorkspaceGraphManager(workspaceRoot)` returns the first-initialized singleton for all subsequent calls regardless of the passed `workspaceRoot`. Multi-workspace (multi-user) scenarios share one graph.
**Fix:** Use a `Map<workspaceRoot, WorkspaceGraphManager>` keyed by the root path. Create per-workspace instances.

---

---

## Section E: API Findings

---

#### [API-P0-01] `POST /api/v1/auth/verify-email` Has No Schema Validation
**File:** `apps/api/src/routes/auth.ts:99`
**Category:** API / Security
**Source:** Phase 04 §18
**Finding:** Only manual `if (!email || !code)` check. No Zod schema, no type validation. Object/array inputs bypass string comparison without error.
**Fix:** Add `validateRequest(z.object({ email: z.string().email(), code: z.string().length(6) }))` middleware.

---

#### [API-P0-02] `POST /api/v1/validate/sync` Holds HTTP Connection with Infinite Polling Loop
**File:** `apps/api/src/routes/validate.ts:472–488`
**Category:** API / Architecture
**Source:** Phase 04 §18
**Finding:** The sync endpoint uses a `while(true)` loop with 200ms sleep inside an Express request handler. No maximum wait duration or request timeout.
**Impact:** Stalled AI jobs permanently tie up HTTP workers. Under load, many concurrent `/sync` requests can exhaust the event loop.
**Fix:** Add a 120-second maximum wait. If exceeded, respond with `202 { jobId }` instructing the client to poll `/result/:jobId`. Or migrate to SSE/WebSocket for completion notification.

---

#### [API-P0-03] `POST /api/v1/validate/batch` Queues Jobs Serially — N Sequential DB Writes
**File:** `apps/api/src/routes/validate.ts:761–773`
**Category:** API / Performance
**Source:** Phase 04 §18
**Finding:** Loops over up to 100 files calling `queueService.addJob()` with `await` inside the loop — 100 sequential round-trips before responding.
**Fix:** Collect all job data objects, then call a `queueService.addJobs(jobDataArray)` bulk-insert method.

---

#### [API-P0-04] `POST /api/v1/validate/scoped-sync` Uses `Promise.all()` for Up to 25 Parallel AI Calls
**File:** `apps/api/src/routes/validate.ts:609`
**Category:** API / Architecture
**Source:** Phase 04 §18
**Finding:** `scoped-sync` calls `orchestrateValidation()` for each file in `Promise.all()`. With `maxFiles = 25`, this fires 25 simultaneous AI calls — uncontrolled burst.
**Fix:** Use `p-limit` to cap concurrency at `plan.maxConcurrentAICalls` (e.g., 3 for free, 5 for pro).

---

#### [API-P0-05] `GET /api/github-pr/health` Is Unauthenticated and Exposes Queue Internals
**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:179`
**Category:** API / Security
**Source:** Phase 04 §18
**Finding:** Queue inspection endpoint returns queue length, processing state, and head job details (repo name, PR number, commit SHA) with no authentication.
**Fix:** Add `requireAdmin` middleware, or remove the endpoint in production.

---

#### [API-P1-01] Inconsistent Error Response Shapes Across Admin Routes
**File:** `apps/api/src/routes/admin.ts`
**Category:** API / Architecture
**Source:** Phase 04 §18
**Finding:** Admin routes return `{ success: false, error: 'string' }` while all other routes return `{ success: false, error: { code, message } }`.
**Fix:** Standardize on the `AppError` / `next(error)` pattern throughout admin routes.

---

#### [API-P1-02] `GET /api/v1/health` Calls `connectDatabase()` on Every Request
**File:** `apps/api/src/routes/health.ts:28`
**Category:** API / Architecture
**Source:** Phase 04 §18
**Finding:** Health check calls `connectDatabase()` each time, potentially opening new Mongoose connections or causing pool churn. Health checks are typically polled frequently by load balancers.
**Fix:** Check `mongoose.connection.readyState === 1` instead of calling `connectDatabase()`.

---

#### [API-P1-03] Plan Upgrade Form Sends Empty Customer Data to PesaPal
**File:** `apps/dashboard/src/app/usage/page.tsx:103–110`
**Category:** API / DataIntegrity
**Source:** Phase 06 §Findings (F06)
**Finding:** `handlePlanAction` hardcodes `{ firstName: '', lastName: '', phone: '' }` in the upgrade request. PesaPal receipts will display blank customer information.
**Fix:** Add a pre-checkout modal to collect customer details, or pre-populate from `GET /api/v1/auth/me` user profile.

---

#### [API-P1-04] `POST /api/v1/validate/discover` — `workspaceRoot` Not Containment-Checked
**File:** `apps/api/src/routes/validate.ts:297`
**Category:** API / Security
**Source:** Phase 08 §4
**Finding:** `fileDiscoveryService.discover()` is called with an unsanitized `workspaceRoot` path. Unlike `safeReadTextFile()` which applies `isSubPath()`, discovery has no path containment check.
**Fix:** Apply `isSubPath(resolvedRoot, allowedBase)` check before calling `discover()`.

---

#### [API-P2-01] Validation Error Details Discarded by `validateRequest` Middleware
**File:** `apps/api/src/middleware/validation.ts:17`
**Category:** API / DX
**Source:** Phase 03 §SECURITY FLAGS (F-14)
**Finding:** Per-field Zod errors are computed but then discarded. Only `'Validation failed'` is returned to the caller.
**Fix:** Include `details: errors` in the error response body.

---

#### [API-P2-02] Navigation Component Re-fetches `/api/auth/me` on Every Page Change
**File:** `apps/dashboard/src/components/Navigation.tsx:114–117`
**Category:** API / Performance
**Source:** Phase 06 §Findings (F09)
**Finding:** `refreshMe()` called in two `useEffect` hooks — on mount and on every `pathname` change. Every client-side navigation triggers a new auth fetch.
**Fix:** Cache user state in React Context or a global store (zustand, jotai). Re-fetch only on explicit events.

---

#### [API-P2-03] Agenda Job Queue Has No Retry Configuration for Transient AI Errors
**File:** `apps/worker/src/worker.ts:27`
**Category:** API / Architecture
**Source:** Phase 07 §10
**Finding:** No `job.attempts(n)` or `job.backoff()` configured. Transient AI API errors (429, 503) permanently fail the job.
**Fix:** Add `job.attempts(3).backoff({ type: 'exponential', delay: 5000 })` in the job definition.

---

#### [API-P2-04] `getQueueStats()` Scans All Jobs Without Index — Full Collection Scan
**File:** `apps/api/src/services/QueueService.ts:139–150`
**Category:** API / Performance
**Source:** Phase 07 §10
**Finding:** `this.agenda.jobs({})` fetches all documents from `agendaJobs` — a full collection scan.
**Fix:** Limit with date filters (jobs from last 24h). Ensure `agendaJobs` has indexes on `nextRunAt`, `lastFinishedAt`. Schedule regular `cleanup()` runs.

---

---

## Section F: Test Coverage Gaps

---

#### [TEST-P0-01] CI Pipeline Is Entirely Non-Functional
**File:** `.github/workflows/ci.yml`
**Category:** Testing / CI
**Source:** Phase 09 §1; Phase 01 §5
**Finding:** Every CI test job calls scripts that do not exist (`test:unit`, `test:integration`, `test:api`, `test:e2e`, `test:performance`). CI also uses `npm ci` in a pnpm monorepo (no `package-lock.json`). The package `validators/multi-llm-ensemble` referenced in the unit-test matrix does not exist. Postman collection at `tests/postman/api-collection.json` does not exist.
**Impact:** The CI pipeline has never successfully run a test. All PRs can merge without any automated quality gate.
**Fix:** Replace all non-existent scripts with the actual commands. Add `pnpm/action-setup@v4` to all jobs. Remove references to non-existent packages. Rebuild CI jobs around what actually exists.

---

#### [TEST-P0-02] Authentication, RBAC, and JWT Verification — Zero Test Coverage
**File:** `apps/api/src/middleware/auth.ts`; `apps/api/src/routes/auth.ts`
**Category:** Testing / Security
**Source:** Phase 09 §4
**Finding:** No test verifies: missing token returns 401, expired token rejected, tampered token rejected, non-admin blocked from admin routes, plan-based access checks.
**Fix:** Add `supertest` integration tests using a test JWT secret. Cover all auth failure cases.

---

#### [TEST-P1-01] Primary Validation API Routes — Zero Test Coverage
**File:** `apps/api/src/routes/validate.ts`
**Category:** Testing / API
**Source:** Phase 09 §4
**Fix:** Add `supertest` tests for `POST /api/v1/validate/sync` and `POST /api/v1/validate/stream` covering: valid request (mocked validators), missing required fields, exhausted credits, rate limiting.

---

#### [TEST-P1-02] Worker App — Empty `__tests__` Directory
**File:** `apps/worker/src/__tests__/`
**Category:** Testing
**Source:** Phase 09 §1
**Fix:** Add unit tests with mocked Agenda and MongoDB clients for the `ai-validation` job handler.

---

#### [TEST-P1-03] Dashboard (Next.js) — Zero Tests
**File:** `apps/dashboard/src/`
**Category:** Testing
**Source:** Phase 09 §3
**Fix:** Add React Testing Library tests for login form, payment flow, and admin user management. Add Playwright smoke test for login → dashboard flow.

---

#### [TEST-P1-04] `packages/shared`, `packages/validator-sdk`, All `packages/validators/*` — Zero Tests
**File:** `packages/shared/`; `packages/validator-sdk/`; `packages/validators/`
**Category:** Testing
**Source:** Phase 09 §3
**Fix:** Add unit tests for each shared utility. Add plugin contract tests for each validator plugin.

---

#### [TEST-P1-05] Credit / Billing System — Zero Test Coverage
**File:** `apps/api/src/services/CreditService.ts`; `apps/api/src/models/Credit.ts`
**Category:** Testing / Financial
**Source:** Phase 09 §4
**Fix:** Add unit tests with mocked MongoDB for: deduct sufficient credits, reject insufficient credits, refund on failure, concurrent deduction idempotency, month boundary reset.

---

#### [TEST-P1-06] Extension Test Files Exist but Cannot Be Executed (No Jest Config or Test Script)
**File:** `extensions/vscode/src/incremental/__tests__/diffAnalyzer.test.ts`; `extensions/vscode/src/quickFix/__tests__/quickFixProvider.test.ts`
**Category:** Testing
**Source:** Phase 09 §2.5
**Fix:** Add `jest`, `ts-jest`, and `jest.config.ts` to `extensions/vscode`. Add `"test": "jest"` script. Update CI to call `npm run test` not `npm run test:e2e`.

---

#### [TEST-P1-07] GitHub PR Review Integration — Zero Test Coverage
**File:** `apps/api/src/integrations/github-pr-review/`
**Category:** Testing / Integration
**Source:** Phase 09 §4
**Fix:** Add unit tests for webhook signature verification (valid and tampered payloads). Add integration tests for PR pipeline with fixture diff data.

---

#### [TEST-P1-08] No E2E Test for Core Validation Workflow in CI
**File:** All
**Category:** Testing
**Source:** Phase 09 §4
**Finding:** The only E2E coverage is `test-e2e-autofix.mjs` — manually run, hardcoded machine paths, hardcoded credentials, not CI-integrated.
**Fix:** Create portable E2E test covering: authenticate → submit code → receive diagnostics → apply fix. Parameterize via env vars.

---

#### [TEST-P2-01] `test-e2e-autofix.mjs` Has Hardcoded Credentials and Machine Paths
**File:** `apps/api/test-e2e-autofix.mjs:14,51–52`
**Category:** Testing / Security
**Source:** Phase 09 §2.8
**Fix:** Replace hardcoded values with `process.env.TEST_EMAIL`, `process.env.TEST_PASSWORD`, `process.env.TEST_REPO`. Add `.env.test.example`.

---

#### [TEST-P2-02] `comprehensiveValidation.test.js` Depends on Compiled Build Artifacts
**File:** `apps/api/__tests__/comprehensiveValidation.test.js`
**Category:** Testing
**Source:** Phase 09 §2.1
**Fix:** Refactor to import TypeScript source directly using `ts-jest`. Inline fixture content as a string constant.

---

#### [TEST-P2-03] `quickFixProvider.test.ts` Has an Unimplemented Ordering Assertion
**File:** `extensions/vscode/src/quickFix/__tests__/quickFixProvider.test.ts:310`
**Category:** Testing
**Source:** Phase 09 §2.6
**Fix:** Add Jest mock spy on `WorkspaceEdit.replace` and assert edits were called in descending line-number order.

---

#### [TEST-P2-04] `apps/api/__tests__/test.js` Is a Fixture Mistakenly Named as a Test
**File:** `apps/api/__tests__/test.js`
**Category:** Testing
**Source:** Phase 09 §2.4
**Fix:** Move to `__fixtures__/errors-fixture.js`. Update reference in `comprehensiveValidation.test.js`.

---

---

## Section G: Prioritized Action Plan

### P0 Items — Fix Immediately, Blockers for Production

| # | Finding ID | File:Line | Fix Summary |
|---|---|---|---|
| 1 | SEC-P0-01 | `routes/plan.ts:170` | Add IP allowlist + PesaPal POST-type IPN with signature verification |
| 2 | SEC-P0-02 | `webhook-router.ts:101` | Throw startup error if `GITHUB_WEBHOOK_SKIP_VERIFY=true` in production |
| 3 | SEC-P0-03 | `middleware/auth.ts:49`; `models/User.ts:68` | Run migration to hash all legacy `apiKeys`; remove plaintext lookup from auth middleware |
| 4 | SEC-P0-04 | `websocket/index.ts:32` | Add DB lookup for WebSocket API key authentication |
| 5 | SEC-P0-05 | `config/index.ts:53` | Require JWT_SECRET unconditionally; remove fallback string |
| 6 | SEC-P0-06 | `config/index.ts:31`; `server.ts:37` | Throw startup error if CORS_ORIGINS unset in production |
| 7 | SEC-P0-07 | `models/ModelProvider.ts:34` | Encrypt BYOK API keys at rest with AES-256-GCM; mask in GET responses |
| 8 | SEC-P0-08 | `models/User.ts:82` | Hash email verification OTP with SHA-256 before storing |
| 9 | SEC-P0-09 | `integrations/autofix/router.ts:64` | Validate `workspaceRoot` against an allowed prefix; sandbox Cline process |
| 10 | SEC-P0-10 | `login/success/page.tsx:22` | Replace URL token passing with opaque exchange code or POST-to-cookie flow |
| 11 | SEC-P0-11 | `routes/validate.ts:297` | Add `authenticate` middleware to `/validate/discover` |
| 12 | SEC-P0-12 | `routes/validate.ts:1047,1150` | Add `authenticate` + ownership check to stream status and delete endpoints |
| 13 | SEC-P0-13 | `routes/auth.ts` (all) | Apply rate limiting middleware to all auth endpoints |
| 14 | SEC-P0-14 | `utils/crypto.ts:3` | Require `API_KEY_HASH_SECRET` unconditionally; no fallback |
| 15 | SEC-P0-15 | `autofix/snapshot-store.ts:6` | Write snapshots to process-owned directory with mode 0o700 |
| 16 | SEC-P0-16 | `app/api/auth/login/route.ts:3` | Use only `API_URL` (no `NEXT_PUBLIC_` prefix) in server-side routes |
| 17 | SEC-P0-17 | `autofix/cline-engine.ts:28` | Use `Map<taskId, Controller>` instead of process-global singleton |
| 18 | DI-P0-01 | `worker.ts` + `creditCheck.ts` | Remove double credit deduction for async path |
| 19 | DI-P0-02 | `CreditService.ts` (`deductActual`) | Add `creditBalance: { $gte: tokensUsed }` guard to prevent negative balance |
| 20 | DI-P0-03 | `CreditService.ts` (`setPlan`) | Do not reset `totalUsed`; add `creditHistory` document instead |
| 21 | DI-P0-04 | `billingService.ts` | Delete inline plan limits; read from `config/plans.ts` only |
| 22 | DI-P0-05 | `PesaPalService.ts` (`checkout`) | Return `redirectUrl` from `checkout()`; do not discard it |
| 23 | DI-P0-06 | `models/PendingPayment.ts:29` | Extend TTL to 72 hours; add payment reconciliation job |
| 24 | API-P0-01 | `routes/auth.ts:99` | Add Zod schema + `validateRequest` to `/auth/verify-email` |
| 25 | API-P0-02 | `routes/validate.ts:472` | Add 120-second maximum wait to `/validate/sync`; respond 202 on timeout |
| 26 | API-P0-03 | `routes/validate.ts:761` | Convert batch job loop to bulk-insert |
| 27 | API-P0-04 | `routes/validate.ts:609` | Apply `p-limit` concurrency cap to `scoped-sync` |
| 28 | API-P0-05 | `webhook-router.ts:179` | Add `requireAdmin` to GitHub health endpoint |
| 29 | TEST-P0-01 | `.github/workflows/ci.yml` | Rewrite CI to use pnpm and existing test commands |
| 30 | TEST-P0-02 | `middleware/auth.ts` | Add supertest auth integration tests |

---

### P1 Items — Fix Before Launch

| # | Finding ID | Title |
|---|---|---|
| 1 | SEC-P1-01 | Replace `Math.random()` OTP with `crypto.randomInt()` |
| 2 | SEC-P1-02 | Implement refresh token rotation and revocation |
| 3 | SEC-P1-03 | Replace split `checkAbuse` + `registerDevice` with `checkAndRegisterDevice` |
| 4 | SEC-P1-04 | Fix dashboard middleware catch block — redirect to `/login` not `/dashboard` |
| 5 | SEC-P1-05 | Fix GitHub webhook HMAC to use raw body bytes |
| 6 | SEC-P1-06 | Remove or gate `/model-providers/test-debug` behind `requireAdmin` |
| 7 | SEC-P1-07 | Limit API key generation to max 5 per user; add revoke endpoint |
| 8 | SEC-P1-08 | Atomic `findOneAndUpdate` for PesaPal IPN `paidAt` guard |
| 9 | SEC-P1-09 | Add `paidAt` check to plan verify endpoint |
| 10 | SEC-P1-10 | Add user consent before autofix sends code to third-party AI |
| 11 | SEC-P1-11 | Pass `privacyMode` through orchestrator; respect `local-only` setting |
| 12 | SEC-P1-12 | Remove hardcoded credentials from maintenance scripts |
| 13 | SEC-P1-13 | Remove card PAN/CVV passthrough; use PesaPal hosted checkout |
| 14 | SEC-P1-14 | Fully escape HTML in outbound email templates |
| 15 | SEC-P1-15 | Enable email redaction in `redactSensitiveData` call |
| 16 | SEC-P1-16 | Add `AbortSignal.timeout()` to all outbound HTTP calls |
| 17 | SEC-P1-17 | Remove `console.log` of user email from register route |
| 18 | SEC-P1-18 | Replace real Atlas cluster URI in `.env.example` with generic placeholder |
| 19 | DI-P1-01 | Add `lastSeen` field to `DeviceFingerprintSchema` |
| 20 | DI-P1-02 | Add enum constraint to `fileType` in `validations` schema |
| 21 | DI-P1-03 | Migrate `userId` FK fields from String to ObjectId |
| 22 | DI-P1-04 | Add unique constraint to `(userId, provider, name)` in `modelproviders` |
| 23 | DI-P1-05 | Adopt `migrate-mongo`; consolidate to single database name |
| 24 | DI-P1-06 | Create `Subscription` Mongoose model; persist `BillingService` state |
| 25 | DI-P1-07 | Replace cache eviction with proper LRU (e.g., `lru-cache` package) |
| 26 | DI-P1-08 | Make `DiskCache.set()` atomic using write-to-temp + rename pattern |
| 27 | DI-P1-09 | Implement Redis-backed `ValidationCache` |
| 28 | DI-P1-10 | Make stream credit deduction awaited (not fire-and-forget) |
| 29 | API-P1-01 | Standardize error response shapes across admin routes |
| 30 | API-P1-02 | Replace `connectDatabase()` in health check with `readyState` check |
| 31 | API-P1-03 | Add pre-checkout form to collect customer name/phone for PesaPal |
| 32 | API-P1-04 | Apply `isSubPath` containment check in `/validate/discover` |
| 33 | TEST-P1-01 | Add supertest tests for primary validation routes |
| 34 | TEST-P1-02 | Add unit tests for worker job handler |
| 35 | TEST-P1-03 | Add React Testing Library + Playwright tests for dashboard |
| 36 | TEST-P1-04 | Add unit tests for all shared packages and validator plugins |
| 37 | TEST-P1-05 | Add unit tests for `CreditService` with mocked MongoDB |
| 38 | TEST-P1-06 | Add jest config + test script to `extensions/vscode` package |
| 39 | TEST-P1-07 | Add tests for GitHub PR review integration |
| 40 | TEST-P1-08 | Create portable E2E test for core validation workflow |

---

### P2 Items — High-Priority Technical Debt

| # | Finding ID | Title |
|---|---|---|
| 1 | SEC-P2-01 | Remove JWT from SSE/WebSocket query parameters |
| 2 | SEC-P2-02 | Remove email enumeration via 409 on registration |
| 3 | SEC-P2-03 | Remove `version` and provider config from public health endpoint |
| 4 | SEC-P2-04 | Remove `apiKey` from `ConfigurationManager.getAll()` |
| 5 | SEC-P2-05 | Fix security `DiagnosticTag.Unnecessary` — use no tag |
| 6 | SEC-P2-06 | Remove `dashboard-key` hardcoded fallback |
| 7 | SEC-P2-07 | Add account status check to refresh token endpoint |
| 8 | SEC-P2-08 | Migrate rate limiter store to Redis |
| 9 | SEC-P2-09 | Fix CLI `execSync` to use array args (`execFileSync`) |
| 10 | SEC-P2-10 | Add JWT expiry check in dashboard middleware |
| 11 | DI-P2-01 | Remove duplicate `timestamp` field from `feedbacks` |
| 12 | DI-P2-02 | Add TTL to non-cache `validations` and all `validationresults` records |
| 13 | DI-P2-03 | Fix `WorkspaceGraphManager` singleton to be per-workspace |
| 14 | API-P2-01 | Include Zod field-level errors in validation middleware response |
| 15 | API-P2-02 | Cache user state in React Context to stop per-navigation auth fetches |
| 16 | API-P2-03 | Add retry configuration to Agenda job (`attempts(3).backoff()`) |
| 17 | API-P2-04 | Add date filter to `getQueueStats()` to avoid full collection scan |
| 18 | TEST-P2-01 | Parameterize E2E script credentials via environment variables |
| 19 | TEST-P2-02 | Refactor `comprehensiveValidation.test.js` to use `ts-jest` directly |
| 20 | TEST-P2-03 | Implement reverse-order assertion in `quickFixProvider.test.ts` |
| 21 | TEST-P2-04 | Move `apps/api/__tests__/test.js` to `__fixtures__/` |

---

## Section H: Final Documentation Build Plan

### H.1 — Project-Docs Files to Create

| Output Document | Primary Source Discovery Files | Key Sections to Draw From |
|---|---|---|
| `docs/PRD.md` | Phase 01 (§1 product overview), Phase 06 (§1 route tree), Phase 05 (§19 data flows) | Feature list, user roles, pricing tiers, core user journeys |
| `docs/ARCHITECTURE.md` (replace `VILLA_ARCHITECTURE.md`) | Phase 01 (§2 directory tree, §7 deployment, §8 env vars), Phase 07 (§6 queue, §7 Redis audit) | Correct the BullMQ/Redis references; add autofix integration diagram; correct port/queue info |
| `docs/API_SPEC.md` (or OpenAPI) | Phase 04 (all sections §4–§16) | Every endpoint: method, path, auth, request/response shapes, error codes |
| `docs/DATABASE_DESIGN.md` | Phase 02 (all sections) | All 8 collections, indexes, relationships, state machines |
| `docs/AUTH_SPEC.md` | Phase 03 (all sections) | JWT flows, token lifecycle, device binding, BYOK, abuse protection |
| `docs/SECURITY_POLICY.md` | Phase 08 (all findings) | Vulnerability disclosure process; known controls; open findings |
| `docs/PRIVACY_POLICY.md` | Phase 05 (§19 orchestrator), Phase 07 (§5 autofix), Phase 03 (§8 extension auth) | What data is collected; what goes to AI providers; local-only mode |
| `docs/INTEGRATION_GUIDE.md` | Phase 07 (§1–§5); Phase 05 (§27 validator-sdk) | PesaPal, GitHub App, AI providers, plugin SDK interface |
| `docs/OPERATIONS_RUNBOOK.md` | Phase 01 (§6 commands, §7 deployment), Phase 05 (§25 worker), Phase 07 (§6 queue) | Scaling workers, draining queue, rollback procedure, alert responses |
| `docs/TEST_STRATEGY.md` | Phase 09 (all sections) | Existing tests, gaps, required frameworks, CI repair plan |
| `docs/ERROR_CODES.md` | Phase 04 (error cases in each endpoint) | All error code strings, HTTP status codes, descriptions |
| `CONTRIBUTING.md` | Phase 01 (§6 commands); Phase 05 (§27 SDK) | pnpm setup, build order, test commands, plugin development guide |
| `CHANGELOG.md` | Phase 01 (§4 VSIX history: 1.1.3–1.6.2) | Version history inferred from VSIX artifacts |

---

### H.2 — Codex Handoff Tasks (Code Changes Required)

| Task | Priority | Source Findings |
|---|---|---|
| Apply rate limiting to all auth routes | P0 | SEC-P0-13; Phase 03 F-02; Phase 08 F-04 |
| Remove JWT/API-key fallback defaults; require unconditionally | P0 | SEC-P0-05; SEC-P0-14; Phase 08 F-05, F-11 |
| Fix CORS empty-array vulnerability in production | P0 | SEC-P0-06; Phase 08 F-08 |
| Encrypt BYOK keys at rest; mask in API responses | P0 | SEC-P0-07; Phase 02 P0 flag |
| Hash email OTP before DB storage | P0 | SEC-P0-08; Phase 02 P0 flag |
| Run legacy `apiKeys` migration and remove plaintext lookup | P0 | SEC-P0-03; Phase 03 F-04 |
| Add WebSocket API key DB lookup | P0 | SEC-P0-04; Phase 03 F-05 |
| Fix autofix workspaceRoot sandbox validation | P0 | SEC-P0-09; Phase 07 P0 |
| Fix IDE OAuth callback to not pass tokens in URL | P0 | SEC-P0-10; Phase 06 F01 |
| Add `authenticate` to `/discover`, stream status, stream delete | P0 | SEC-P0-11, SEC-P0-12; Phase 04 |
| Fix async job double credit deduction | P0 | DI-P0-01; Phase 05 P0-4 |
| Add `deductActual` floor guard | P0 | DI-P0-02; Phase 05 P0-2 |
| Fix CORS empty array to use `false` not `[]` in production | P0 | SEC-P0-06 |
| Add GitHub webhook production guard for skip-verify flag | P0 | SEC-P0-02; Phase 08 F-02 |
| Fix autofix controller singleton (per-task controller map) | P0 | SEC-P0-17; Phase 07 |
| Fix snapshot store path to process-owned directory | P0 | SEC-P0-15; Phase 07 |
| Remove `NEXT_PUBLIC_API_URL` fallback from server-side routes | P0 | SEC-P0-16; Phase 06 F03 |
| Add 120s timeout to `/validate/sync` infinite loop | P0 | API-P0-02; Phase 04 |
| Rewrite CI workflow to use pnpm and real test scripts | P0 | TEST-P0-01; Phase 09 §1 |
| Add `crypto.randomInt` for OTP generation | P1 | SEC-P1-01; Phase 03 F-09 |
| Implement refresh token rotation and version counter | P1 | SEC-P1-02; Phase 08 F-19 |
| Respect `privacyMode: local-only` in orchestrator | P1 | SEC-P1-11; Phase 05 §19 |
| Remove card PAN passthrough from plan upgrade | P1 | SEC-P1-13; Phase 07 |
| Make stream credit deduction awaited | P1 | DI-P1-10; Phase 05 §15 |
| Add LRU eviction to `ValidationCache` | P1 | DI-P1-07; Phase 05 §14 |
| Implement Redis-backed `ValidationCache` | P1 | DI-P1-09; Phase 07 §7 |
| Add atomic DiskCache write (temp + rename) | P1 | DI-P1-08; Phase 05 §6 |
| Add `lastSeen` to DeviceFingerprint schema | P1 | DI-P1-01; Phase 02 |
| Add unique constraint to ModelProvider compound index | P1 | DI-P1-04; Phase 02 |
| Add supertest auth integration tests | P1 | TEST-P0-02; Phase 09 §4 |
| Add jest config to extensions/vscode and wire up existing tests | P1 | TEST-P1-06; Phase 09 §2.5 |

---

### H.3 — Status Classification: INFERRED vs CONFIRMED vs UNKNOWN

#### CONFIRMED (directly read from source files)
- All 8 Mongoose model schemas (Phase 02)
- All Express route definitions, middleware chains, and response shapes (Phase 04)
- JWT configuration, token expiry values, algorithm whitelist (Phase 03)
- Rate limiter existence and non-application to routes (Phase 03 §6)
- Credit accounting model: 1 credit = 2000 tokens, raw token storage (Phase 05 §1)
- Cline fork version (3.74.0), three active autofix bugs documented in handoff MD files (Phase 07 §5)
- CI workflow job definitions and script names vs. reality (Phase 01 §5; Phase 09 §1)
- Agenda.js as the actual queue backend (not BullMQ) — confirmed in worker.ts and package.json (Phase 01 §3)
- Redis has been removed; all caching is in-memory (Phase 07 §7)
- `privacyMode` is hardcoded to `third-party-allowed` in `buildVillaAiInput` (Phase 05 §19)
- Double credit deduction path for async jobs (Phase 05 §25)

#### INFERRED (strongly implied by code structure but not directly traced end-to-end)
- The extent of data in the `villa_db` database vs `ai_validator` (only `upgrade-plan.ts` script references it; actual production data distribution is UNKNOWN)
- Whether the `CORS_ORIGINS` env var is actually set in the Render production deployment (render.yaml does not declare it — UNKNOWN if set manually in Render dashboard)
- Whether `GITHUB_WEBHOOK_SKIP_VERIFY` is set in any live environment (no evidence either way)
- Exact performance impact of in-memory cache misses across multiple Render worker instances
- Whether any users currently have plaintext API keys in the legacy `apiKeys` array (schema still defines it; migration "in progress" per comment, but no migration script found)

#### UNKNOWN (evidence missing — specific investigation needed)
- Whether `apps/api/.env` with real production secrets exists locally but is gitignored (`.env` not tracked; `.env.example` has the Atlas hostname — real credentials may exist locally)
- The actual content of `apps/cli/` beyond its presence (CLI purpose and users undocumented — Phase 01 §10)
- Whether `cursor-villa-bridge/` ever existed or is a placeholder (directory not found on disk — Phase 07 §9)
- Exact MongoDB Atlas cluster configuration (network access rules, IP allowlist, backup retention)
- Whether `PESAPAL_ENV=production` is set in the live Render deployment (not in `render.yaml`; unknown if manually configured)
- The real OTP brute-force exposure window: whether the MongoDB `emailVerificationExpiry` field is correctly checked on every attempt
- Whether the autofix bundle (`dist-autofix/autofix-entry.cjs`) in the current working tree includes the three documented bug fixes from `AUTOFIX_REVERT_FIX.md`, or whether they are still pending a rebuild
- Actual token counts and API costs on production (no telemetry or analytics export was available)

---

*End of Phase 10 — Gap Analysis & Master Flaw Report*
*Total findings: 17 P0, 40 P1, 21 P2 = 78 total findings across all phases*
