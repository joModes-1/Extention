# Tasks Index — Villa Code (AI Validator)

> Generated from reverse scan findings. Sorted: P0 security → data integrity → auth → API → tests → ops → P2.
> Evidence source: discovery phases 01–10. Scan date 2026-06-12.

---

## P0 — Critical: Fix Before Any Production Traffic

| ID | Title | Category | Effort | Depends On | File |
|----|-------|---------|--------|-----------|------|
| TASK-001 | Fix CORS: empty array reflects all origins | Security | S | — | `tasks/TASK-001-fix-cors-empty-origin.md` |
| TASK-002 | Block JWT secret hardcoded fallback | Security | S | — | `tasks/TASK-002-jwt-secret-no-fallback.md` |
| TASK-003 | Block API_KEY_HASH_SECRET hardcoded fallback | Security | S | TASK-002 | `tasks/TASK-003-api-key-hash-secret-no-fallback.md` |
| TASK-004 | Fix WebSocket API key auth (accepts any string) | Security | S | — | `tasks/TASK-004-websocket-apikey-auth.md` |
| TASK-005 | Add auth to stream session status + delete endpoints | Security | S | — | `tasks/TASK-005-auth-stream-session-endpoints.md` |
| TASK-006 | Add auth to /validate/discover endpoint | Security | S | — | `tasks/TASK-006-auth-validate-discover.md` |
| TASK-007 | Sandbox autofix workspaceRoot (path traversal) | Security | M | — | `tasks/TASK-007-sandbox-autofix-workspace.md` |
| TASK-008 | Fix tokens in URL on OAuth callback | Security | M | — | `tasks/TASK-008-tokens-in-url.md` |
| TASK-009 | Confirm + add auth to all autofix sub-routes | Security | S | — | `tasks/TASK-009-autofix-routes-auth.md` |
| TASK-010 | Add HMAC/IP guard to PesaPal IPN endpoint | Security | M | — | `tasks/TASK-010-pesapal-ipn-security.md` |
| TASK-011 | Block GITHUB_WEBHOOK_SKIP_VERIFY in production | Security | S | — | `tasks/TASK-011-github-webhook-skip-verify.md` |
| TASK-012 | Migrate legacy plaintext apiKeys to hashed | DataIntegrity | M | — | `tasks/TASK-012-migrate-legacy-api-keys.md` |
| TASK-013 | Encrypt ModelProvider.apiKey at rest | DataIntegrity | L | — | `tasks/TASK-013-encrypt-model-provider-keys.md` |
| TASK-014 | Hash emailVerificationCode before storing | DataIntegrity | S | — | `tasks/TASK-014-hash-email-otp.md` |

## P1 — Important: Fix Before Launch

| ID | Title | Category | Effort | Depends On | File |
|----|-------|---------|--------|-----------|------|
| TASK-015 | Apply rate limiting to all auth endpoints | Security | S | — | `tasks/TASK-015-rate-limit-auth-routes.md` |
| TASK-016 | Apply rate limiting to validate routes | Security | S | — | `tasks/TASK-016-rate-limit-validate-routes.md` |
| TASK-017 | Fix refresh token rotation (7d stolen token) | Security | M | — | `tasks/TASK-017-refresh-token-rotation.md` |
| TASK-018 | Replace Math.random() with crypto.randomInt() in OTP | Security | S | — | `tasks/TASK-018-crypto-otp-generation.md` |
| TASK-019 | Replace TOCTOU abuse check with atomic method | Security | S | — | `tasks/TASK-019-atomic-abuse-check.md` |
| TASK-020 | Fix MONGODB_URI: throw if unset in production | Security | S | — | `tasks/TASK-020-mongodb-uri-required.md` |
| TASK-021 | Fix PendingPayment.amount: Number → integer cents | DataIntegrity | M | — | `tasks/TASK-021-payment-amount-integer.md` |
| TASK-022 | Add floor guard to CreditService.deductActual | DataIntegrity | S | — | `tasks/TASK-022-credit-deduct-floor.md` |
| TASK-023 | Add lastSeen field to DeviceFingerprint schema | DataIntegrity | S | — | `tasks/TASK-023-device-fingerprint-lastseen.md` |
| TASK-024 | Extend PendingPayment TTL to 72h | DataIntegrity | S | — | `tasks/TASK-024-pending-payment-ttl.md` |
| TASK-025 | Add unique constraint to ModelProvider (userId+provider+name) | DataIntegrity | S | — | `tasks/TASK-025-modelprovider-unique.md` |
| TASK-026 | Add soft-delete to validations, feedbacks, modelproviders | DataIntegrity | M | — | `tasks/TASK-026-soft-delete.md` |
| TASK-027 | Fix refresh endpoint to check user status | Auth | S | — | `tasks/TASK-027-refresh-status-check.md` |
| TASK-028 | Fix dashboard auth catch: redirect to /login not /dashboard | Auth | S | — | `tasks/TASK-028-dashboard-auth-catch.md` |
| TASK-029 | Remove NEXT_PUBLIC_API_KEY hardcoded fallback | Security | S | — | `tasks/TASK-029-dashboard-api-key.md` |
| TASK-030 | Remove admin password console.log from create-admin script | Security | S | — | `tasks/TASK-030-admin-password-log.md` |
| TASK-031 | Fix CI: replace npm ci with pnpm install | Testing | M | — | `tasks/TASK-031-fix-ci-pnpm.md` |
| TASK-032 | Fix autofix 3 bugs (path cleared, saveDocument false, ignored return) | Feature | M | — | `tasks/TASK-032-fix-autofix-bugs.md` |
| TASK-033 | Create worker .env.example | Ops | S | — | `tasks/TASK-033-worker-env-example.md` |
| TASK-034 | Fix QUEUE_CONCURRENCY default (50 → 5) | Ops | S | — | `tasks/TASK-034-queue-concurrency-default.md` |
| TASK-035 | Add Zod validation error details to API responses | API | S | — | `tasks/TASK-035-zod-error-details.md` |
| TASK-036 | Add timeout to PesaPal and AI HTTP calls | API | S | — | `tasks/TASK-036-http-timeouts.md` |
| TASK-037 | Add request timeout to /validate/sync polling loop | API | S | — | `tasks/TASK-037-sync-request-timeout.md` |
| TASK-038 | Mask apiKey in GET /model-providers response | Security | S | TASK-013 | `tasks/TASK-038-mask-api-key-response.md` |
| TASK-039 | Write CreditService unit tests | Testing | M | TASK-031 | `tasks/TASK-039-credit-service-tests.md` |
| TASK-040 | Write auth middleware tests | Testing | M | TASK-031 | `tasks/TASK-040-auth-middleware-tests.md` |

## P2 — Technical Debt (High Priority)

| ID | Title | Category | Effort |
|----|-------|---------|--------|
| TASK-041 | Remove dead rate-limiter imports in validate.ts | Code | S |
| TASK-042 | Remove ConfigurationManager.getAll() apiKey exposure | Code | S |
| TASK-043 | Remove duplicate Feedback.timestamp field | DataIntegrity | S |
| TASK-044 | Add TTL to non-cache Validation records | DataIntegrity | S |
| TASK-045 | Fix WorkspaceGraphManager singleton (ignores workspaceRoot) | Logic | M |
| TASK-046 | Register QuickFix providers in extension.ts | Feature | M |
| TASK-047 | Replace fake StreamingService with real SSE | Feature | L |
| TASK-048 | Fix BillingService: add MongoDB persistence | DataIntegrity | L |
| TASK-049 | Fix AnalyticsService: add MongoDB persistence | DataIntegrity | L |
| TASK-050 | Update README/SETUP_GUIDE: Agenda not BullMQ, no Redis | Docs | S |
| TASK-051 | Fix monitoring alerts: replace BullMQ metrics with Agenda metrics | Ops | M |
| TASK-052 | Remove committed .vsix binaries from git | Ops | S |
| TASK-053 | Remove 50+ ad-hoc test scripts from root | Ops | S |
| TASK-054 | Fix Turborepo: set cache:false on dev and clean tasks | Ops | S |
| TASK-055 | Remove cline-main dist-autofix from git tracking | Ops | S |
| TASK-056 | Consolidate to single database name (ai_validator only) | DataIntegrity | M |
| TASK-057 | Fix dashboard workspace filter: @ai-validator/dashboard → ai-validator-dashboard | Ops | S |
