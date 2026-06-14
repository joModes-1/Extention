# Master Bug Register — Villa Code (AI Validator)

> Compiled from: discovery phases 01–10, file-ledger/01-api-ledger.md
> Every finding is sourced from actual code read by the scan agents.
> Date: 2026-06-13

---

## Summary Counts

| Category | P0 | P1 | P2 | Total |
|----------|-----|-----|-----|-------|
| Security Vulnerabilities | 17 | 11 | 4 | **32** |
| Dead Code / Stubs | 0 | 5 | 14 | **19** |
| Conflicting Implementations | 2 | 5 | 2 | **9** |
| Race Conditions / TOCTOU | 3 | 4 | 1 | **8** |
| Data Integrity Bugs | 4 | 9 | 5 | **18** |
| Logic / Business Logic Bugs | 1 | 8 | 9 | **18** |
| API / Endpoint Bugs | 5 | 8 | 7 | **20** |
| Configuration / Environment Bugs | 3 | 7 | 6 | **16** |
| Architecture / Structural Problems | 0 | 5 | 9 | **14** |
| **TOTAL** | **35** | **62** | **57** | **154** |

---

## CATEGORY 1 — Security Vulnerabilities

### P0 — Production Blockers

| # | Title | File | Line |
|---|-------|------|------|
| S-01 | PesaPal IPN endpoint has no auth or signature verification | `routes/plan.ts` | 170 |
| S-02 | GITHUB_WEBHOOK_SKIP_VERIFY not blocked in production | `integrations/github-pr-review/webhook-router.ts` | 101 |
| S-03 | Legacy plaintext API keys stored in MongoDB and actively queried | `middleware/auth.ts` | 49–55 |
| S-04 | WebSocket API key auth accepts any arbitrary string — no DB lookup | `websocket/index.ts` | 32–36 |
| S-05 | JWT secret falls back to known committed string in non-production | `config/index.ts` | 53 |
| S-06 | CORS empty array reflects ALL origins with credentials enabled | `config/index.ts` / `server.ts` | 31–34 / 37–40 |
| S-07 | BYOK API keys stored in plaintext in `modelproviders` collection | `models/ModelProvider.ts` | 34 |
| S-08 | Email OTP stored in plaintext in `users` collection | `models/User.ts` | 82 |
| S-09 | Autofix `workspaceRoot` accepted without sandbox — arbitrary file write | `integrations/autofix/router.ts` | 64–66 |
| S-10 | JWT access + refresh tokens passed as URL params on OAuth callback | `dashboard/app/login/success/page.tsx` | 22–27 |
| S-11 | `POST /validate/discover` unauthenticated — server filesystem enumeration | `routes/validate.ts` | 297 |
| S-12 | Stream session status + delete endpoints unauthenticated | `routes/validate.ts` | 1047, 1150 |
| S-13 | No rate limiting on any auth endpoint (login, register, OTP, refresh) | `routes/auth.ts` | all routes |
| S-14 | `API_KEY_HASH_SECRET` falls back to known plaintext default | `utils/crypto.ts` | 3 |
| S-15 | Autofix snapshot file written to world-readable `/tmp` | `integrations/autofix/snapshot-store.ts` | 6 |
| S-16 | `NEXT_PUBLIC_API_URL` used as server-side backend URL — exposes internal URL in client bundle | `dashboard/app/api/auth/login/route.ts` | 3 |
| S-17 | Autofix controller is a singleton — concurrent users share one controller, cross-contamination possible | `integrations/autofix/cline-engine.ts` | 28–31 |

### P1 — Fix Before Launch

| # | Title | File | Line |
|---|-------|------|------|
| S-18 | OTP generated with `Math.random()` — not cryptographically secure | `routes/auth.ts` | 57, 182, 215 |
| S-19 | Refresh tokens not rotated; 7-day tokens have no revocation mechanism | `routes/auth.ts` | 277 |
| S-20 | Dashboard admin auth catch block redirects to `/dashboard` not `/login` | `dashboard/src/middleware.ts` | 55–60 |
| S-21 | GitHub webhook HMAC computed against re-serialized body — `rawBody` never set | `integrations/github-pr-review/webhook-router.ts` | 90–93 |
| S-22 | `POST /model-providers/test-debug` accessible to any authenticated user — API key oracle | `routes/modelProviders.ts` | 212 |
| S-23 | No rate limiting on API key generation; old keys not revoked when new one is issued | `routes/auth.ts` | 558 |
| S-24 | PesaPal IPN TOCTOU — two concurrent IPN deliveries can both pass `paidAt` guard | `routes/plan.ts` | 185–191 |
| S-25 | Plan verify endpoint does not check `paidAt` — can double-apply plan upgrade | `routes/plan.ts` | 228–233 |
| S-26 | Autofix sends full file content to third-party AI without user consent notice | `integrations/autofix/router.ts` | 133–138 |
| S-27 | `privacyMode: 'local-only'` silently overridden to `'third-party-allowed'` in orchestrator | `orchestrator/index.ts` | `buildVillaAiInput` |
| S-28 | `NEXT_PUBLIC_API_KEY` falls back to hardcoded `'dashboard-key'` | `dashboard/src/lib/api-config.ts` | 10 |

### P2

| # | Title | File | Line |
|---|-------|------|------|
| S-29 | Refresh endpoint does not check `user.status` — disabled users can still refresh | `routes/auth.ts` | 321 |
| S-30 | OTP comparison uses plain `!==` not timing-safe compare | `routes/auth.ts` | verify-email handler |
| S-31 | `ConfigurationManager.getAll()` returns legacy plaintext `apiKey` from settings | `extensions/vscode/src/config/ConfigurationManager.ts` | 28 |
| S-32 | GET `/admin/users` includes `emailVerificationCode` field in response | `routes/admin.ts` | list handler |

---

## CATEGORY 2 — Dead Code / Stubs

> Functions that are defined, imported, or referenced but do nothing, are never called, or always return hardcoded values.

### P1 — Broken Features

| # | Title | File | Notes |
|---|-------|------|-------|
| D-01 | `AIReasoningService.simulateAIJudgement` is hardcoded stub — no real AI called | `reasoner/aiReasoningService.ts` | Labelled "MVP", in production |
| D-02 | `NormalizationService.normalizeAndBuildGraph` always returns `{ symbol: 'placeholder_symbol' }` | `reasoner/normalizationService.ts` | Reasoning layer produces no output |
| D-03 | `ChangeAnalyzer.analyze` always returns `{ isMeaningful: true, changeType: 'unknown' }` | `services/changeAnalyzer.ts` | Never analyzed |
| D-04 | Entire autofix feature broken — 3 bugs cause all file edits to revert within 3.5 seconds | `cline-main/src/` | 3 specific code bugs |
| D-05 | `QuickFix providers` implemented in extension but never registered in `extension.ts` | `extensions/vscode/src/quickFix/` | User sees no quick fixes |

### P2 — Technical Debt

| # | Title | File | Notes |
|---|-------|------|-------|
| D-06 | `BillingService.processPayment` logs and returns `true` — no actual payment | `services/billingService.ts` | Entire service is stub |
| D-07 | `AnalyticsService.getTrendData` always returns `{ data: [] }` | `services/analyticsService.ts` | Never implemented |
| D-08 | `AnalyticsService` CSV export returns hardcoded string `'CSV export not yet implemented'` | `services/analyticsService.ts` | Not an error, not output |
| D-09 | `merger.ts` — `mergeNearbyIssues` and `createCompositeIssue` defined but never called | `orchestrator/merger.ts` | Dead functions |
| D-10 | `CreditService.upgradeToPro` — deprecated wrapper, superseded by `setPlan` | `services/CreditService.ts` | Dead method |
| D-11 | `CreditService.deductCredits` (legacy) coexists with `reserveAndDeduct` — some callers still use legacy | `services/CreditService.ts` | Two paths, one old |
| D-12 | `createRateLimiter` and `createBurstLimiter` imported in validate.ts but never instantiated or called | `routes/validate.ts` | 9 |
| D-13 | `runner.ts` Layer 2 — declared in layered mode, has comment "not implemented", silently skipped | `orchestrator/runner.ts` | Layer 2 always absent |
| D-14 | Notifications dashboard page renders "Coming soon" — no implementation | `dashboard/app/notifications/page.tsx` | Stub page |
| D-15 | `freeUserRateLimit`, `proUserRateLimit`, `ipRateLimit`, `globalRateLimit` defined — no route uses any | `middleware/rateLimit.ts` | All limiters are dead |
| D-16 | `apps/cli/` present on disk — undocumented, not in workspace config, purpose unknown | `apps/cli/` | Potential dead app |
| D-17 | `cursor-villa-bridge/` present — not in workspace config, purpose unknown | `cursor-villa-bridge/` | Unknown, potentially dead |
| D-18 | `analyticsService-backup.ts` exists alongside `analyticsService.ts` | `services/analyticsService-backup.ts` | Dead backup file committed |
| D-19 | `EnhancedOrchestrator` / `validationOrchestrator` — same class exported under two names, both in use inconsistently | `orchestrator/index.ts` | Alias confusion |

---

## CATEGORY 3 — Conflicting Implementations

> Two or more systems doing the same job differently, producing contradictions.

### P0

| # | Title | Conflict |
|---|-------|---------|
| C-01 | `BillingService` plan limits vs `config/plans.ts` — completely different values for same plans | BillingService: free=1000 validations, pro=$29/10000 validations. plans.ts: free=100 validations, different prices. Two sources of truth. Neither knows about the other. |
| C-02 | `validators/index.ts` Claude-only allowlist vs `orchestrator/runner.ts` which loads all validators | `getValidatorInstances()` returns only Claude. `runValidators()` is called with what it receives — effectively only Claude runs, but runner.ts has logic for ESLint, TypeScript, tree-sitter that never executes. |

### P1

| # | Title | Conflict |
|---|-------|---------|
| C-03 | `rateLimit.ts` (in-memory token bucket) vs `rateLimiter.ts` (express-rate-limit) — two rate limiting systems, neither applied | Two separate middleware files with different implementations. Routes import from both. Neither is used on any route. |
| C-04 | `ValidationCache` (in-memory, 1h TTL) vs `DiskCache` (filesystem, configurable TTL) — two caches with no coordination | Both cache by content hash. DiskCache is the "real" cache. ValidationCache is checked first but is per-process and empty after restart. They can return different results for the same key. |
| C-05 | `CreditService.reserveAndDeduct` vs `CreditService.deductCredits` (deprecated) — two credit deduction paths | Some routes call `reserveAndDeduct`, others call `deductCredits`. The deprecated path has no user-init fallback. |
| C-06 | `QUEUE_CONCURRENCY` env var (read by config/index.ts) vs `AGENDA_CONCURRENCY` (set by Render, PM2) — same setting, different names | Config reads `QUEUE_CONCURRENCY` with default 50. All deployments set `AGENDA_CONCURRENCY=5`. These never match. |
| C-07 | `BillingService` (in-memory) running alongside `CreditService` (MongoDB) — parallel billing systems | Real credit deductions go through `CreditService`. `BillingService.trackUsage` runs separately and counts independently. Reports from each give different numbers. |

### P2

| # | Title | Conflict |
|---|-------|---------|
| C-08 | `WorkspaceGraphManager` singleton ignores `workspaceRoot` param after first call | First caller "wins" — all subsequent calls return the graph for the first caller's workspace. Multi-user requests silently get wrong workspace. |
| C-09 | `orchestrator/index.ts` has both `enhancedOrchestrator` and `validationOrchestrator` exports — same instance | Different parts of the codebase import different names. No difference in behavior but creates confusion about which is authoritative. |

---

## CATEGORY 4 — Race Conditions / TOCTOU

### P0

| # | Title | File | Line |
|---|-------|------|------|
| R-01 | PesaPal IPN: `findOne({paidAt:{$exists:false}})` + `save()` — two separate ops, both can pass before either sets `paidAt` | `routes/plan.ts` | 185–191 |
| R-02 | Plan verify: duplicate upgrade possible via concurrent polling before `paidAt` is set | `routes/plan.ts` | 228–233 |
| R-03 | Autofix singleton `_controller` — second user's `initTask()` overwrites first user's task state | `integrations/autofix/cline-engine.ts` | 28–31 |

### P1

| # | Title | File | Line |
|---|-------|------|------|
| R-04 | Abuse protection: `checkAbuse()` + `registerDevice()` are separate — TOCTOU allows device limit bypass | `middleware/abuseProtection.ts` | 28–53 |
| R-05 | `checkAndRegisterDevice` — `countDocuments` + `create` not atomic — still has TOCTOU at DB level | `services/AbuseProtectionService.ts` | 37–91 |
| R-06 | `CreditService.checkAndConsumeQuota` month-boundary reset: read → check → reset → increment as 3 ops | `services/CreditService.ts` | month logic |
| R-07 | `ValidationStreamManager` max 100 sessions — throws raw `Error` when full (no 503, no graceful handling) | `services/ValidationStreamManager.ts` | createSession |

### P2

| # | Title | File |
|---|-------|------|
| R-08 | `FileDiscoveryService.scanDirectory` mutates `config.currentCount` during recursion — not safe for concurrent scans | `services/FileDiscoveryService.ts` |

---

## CATEGORY 5 — Data Integrity Bugs

### P0

| # | Title | File | Line |
|---|-------|------|------|
| DI-01 | `PendingPayment.amount` stored as IEEE 754 float — monetary amounts have rounding errors | `models/PendingPayment.ts` | 19 |
| DI-02 | `CreditService.deductActual` uses `$inc` with no floor — can drive `creditBalance` below zero | `services/CreditService.ts` | deductActual |
| DI-03 | `ModelProvider.apiKey` plaintext in DB | `models/ModelProvider.ts` | 34 |
| DI-04 | `User.emailVerificationCode` plaintext in DB | `models/User.ts` | 82 |

### P1

| # | Title | File | Line |
|---|-------|------|------|
| DI-05 | `CreditService.setPlan` resets `totalUsed` to 0 — billing history destroyed on plan change | `services/CreditService.ts` | setPlan |
| DI-06 | `PendingPayment` TTL 24h — payment webhook >24h after order = user pays, never upgraded | `models/PendingPayment.ts` | 29 |
| DI-07 | `DeviceFingerprint.lastSeen` in TypeScript interface but missing from Mongoose schema — never persists | `models/DeviceFingerprint.ts` | schema |
| DI-08 | `ModelProvider` compound index explicitly `unique: false` — duplicate BYOK configs per user allowed | `models/ModelProvider.ts` | 53 |
| DI-09 | `ValidationResult.insertMany` uses `{ ordered: false }` and ignores errors — silent data loss on batch fail | `models/ValidationResult.ts` | insertMany |
| DI-10 | No migration framework — schema changes applied ad-hoc, no version tracking, rollback impossible | Multiple | — |
| DI-11 | Two MongoDB database names in use: `ai_validator` and `villa_db` | `scripts/upgrade-plan.ts` | 49 |
| DI-12 | `create-admin.ts` hardcodes `admin@example.com` / `AdminPass123!` + prints password to stdout | `scripts/create-admin.ts` | 19–23, 83 |
| DI-13 | `reset-credits.ts` hardcodes personal email and production payment UUID | `scripts/reset-credits.ts` | 11 |

### P2

| # | Title | File |
|---|-------|------|
| DI-14 | `Feedback.timestamp` duplicates `createdAt` — two timestamps for same event, can diverge | `models/Feedback.ts` |
| DI-15 | `Validation.fileType` has no enum constraint — any string accepted at DB level | `models/Validation.ts` |
| DI-16 | All FK fields stored as `String` not `ObjectId` — no referential integrity, no Mongoose populate | All models |
| DI-17 | Non-cache-hit `Validation` records have no TTL — unbounded collection growth | `models/Validation.ts` |
| DI-18 | `Validation.costEstimate` stored as float | `models/Validation.ts` |

---

## CATEGORY 6 — Logic / Business Logic Bugs

### P0

| # | Title | File | Line |
|---|-------|------|------|
| L-01 | `privacyMode: 'local-only'` hardcoded to `'third-party-allowed'` in orchestrator — user preference ignored | `orchestrator/index.ts` | `buildVillaAiInput` |

### P1

| # | Title | File | Line |
|---|-------|------|------|
| L-02 | Two API keys silently created at registration (one on register, one on verify-email) — user has 2 unannounced keys | `routes/auth.ts` | register + verify-email |
| L-03 | Machine binding check bypassed entirely when `NODE_ENV === 'development'` | `routes/auth.ts` | login handler |
| L-04 | Month boundary in `checkAndConsumeQuota`: read+check+reset+increment as 3 separate ops — double-spend possible | `services/CreditService.ts` | checkAndConsumeQuota |
| L-05 | `runner.ts` Layer 3 AI validators skip for free plan only in `runLayeredValidation`, NOT in `runValidators` | `orchestrator/runner.ts` | runValidators path |
| L-06 | `QueueService.getJobStatus` returns `'waiting'` for queued jobs — polling in `/sync` expects explicit states | `services/QueueService.ts` | getJobStatus |
| L-07 | `QueueService.cleanup` deletes jobs after 24h — late-polling clients lose completed results | `services/QueueService.ts` | cleanup |
| L-08 | `validatorManager.getValidators()` throws if called before `initialize()` — server accepts traffic before validators are ready | `validators/manager.ts` | getValidators |

### P2

| # | Title | File |
|---|-------|------|
| L-09 | `BillingService.trackUsage` uses float addition (`+= 0.01`) for cost — floating point drift accumulates | `services/billingService.ts` |
| L-10 | `AnalyticsService.getTopRecurringIssues` fix-rate calculation uses wrong running average | `services/analyticsService.ts` |
| L-11 | `ChunkManager.createChunks` assigns `chunkId` using `Date.now()` — not unique under rapid concurrent calls | `services/ChunkManager.ts` |
| L-12 | `merger.ts mergeResults` groups by `Math.floor(startLine/5)` — issues 4 lines apart in different buckets never merged | `orchestrator/merger.ts` |
| L-13 | `WorkspaceGraphManager.getWorkspaceGraphManager` returns same singleton for all subsequent calls regardless of param | `services/WorkspaceGraphManager.ts` |
| L-14 | `orchestrateValidation` `workspaceRoot` hardcoded to `path.resolve(process.cwd(), '..', '..')` — wrong in any deployment | `orchestrator/index.ts` |
| L-15 | `orchestrator` `CACHE_VERSION = 'v1'` hardcoded — no automatic invalidation when models or validators change | `orchestrator/index.ts` |
| L-16 | `PLAN_PRICES` in plan.ts only contains `PRO` — adding any new paid plan silently returns "not supported" | `routes/plan.ts` |
| L-17 | `feedback.ts GET /stats/summary` registered after `GET /:issueId` — Express matches wrong route (`:issueId = "stats"`) | `routes/feedback.ts` |
| L-18 | `validate/scoped-sync` uses `Promise.all` with no concurrency cap — can blast AI provider with N parallel calls | `routes/validate.ts` |

---

## CATEGORY 7 — API / Endpoint Bugs

### P0

| # | Title | File | Line |
|---|-------|------|------|
| A-01 | `GET /validate/stream/:sessionId/status` — no auth, anyone can read validation output | `routes/validate.ts` | 1047 |
| A-02 | `DELETE /validate/stream/:sessionId` — no auth, anyone can cancel active sessions | `routes/validate.ts` | 1150 |
| A-03 | `POST /validate/discover` — no auth, server filesystem scan exposed publicly | `routes/validate.ts` | 297 |
| A-04 | `GET /api/v1/model-providers` returns full plaintext API keys to browser | `routes/modelProviders.ts` | GET handler |
| A-05 | Autofix sub-routes (`/:taskId/status`, `/diff`, `/accept`, `/reject`) — auth not confirmed per-route | `integrations/autofix/router.ts` | sub-routes |

### P1

| # | Title | File | Line |
|---|-------|------|------|
| A-06 | `POST /auth/register` — no rate limit | `routes/auth.ts` | register |
| A-07 | `POST /auth/login` — no rate limit | `routes/auth.ts` | login |
| A-08 | `POST /auth/verify-email` — no Zod schema, no rate limit | `routes/auth.ts` | verify-email |
| A-09 | `POST /auth/resend-verification` — no rate limit (email bombing possible) | `routes/auth.ts` | resend |
| A-10 | `POST /validate/batch` — N+1 queue writes (iterates files in loop, one `addJob` per file) | `routes/validate.ts` | batch handler |
| A-11 | `POST /validate/sync` — infinite polling loop, no request timeout, holds Express worker indefinitely | `routes/validate.ts` | sync handler |
| A-12 | All validate endpoints — rate limiters imported but never applied | `routes/validate.ts` | 9 |
| A-13 | Zod validation errors discarded in `validateRequest` — clients get "Validation failed" with no field detail | `middleware/validation.ts` | 17–19 |

### P2

| # | Title | File |
|---|-------|------|
| A-14 | `GET /feedback/` — `limit` and `offset` from query params with no upper bound | `routes/feedback.ts` |
| A-15 | `GET /usage/history` — `days` param with no upper bound cap (36500 years possible) | `routes/usage.ts` |
| A-16 | `GET /health` — calls `connectDatabase()` on each check, spams connection attempts when DB is down | `routes/health.ts` |
| A-17 | `GET /admin/users` — includes `emailVerificationCode` in response to admin | `routes/admin.ts` |
| A-18 | Stream session IDs include `Date.now()` timestamp prefix — reveals request timing | `services/ValidationStreamManager.ts` |
| A-19 | `POST /agent/plan` — no timeout on AI provider `fetch()` call, hangs indefinitely | `routes/agent.ts` |
| A-20 | `POST /model-providers/list` and `test` — no timeout on outbound provider calls | `routes/modelProviders.ts` |

---

## CATEGORY 8 — Configuration / Environment Bugs

### P0

| # | Title | File | Line |
|---|-------|------|------|
| CF-01 | `JWT_SECRET` falls back to known committed string in non-production | `config/index.ts` | 53 |
| CF-02 | `API_KEY_HASH_SECRET` falls back through `JWT_SECRET` to `'default-secret-change-in-production'` | `utils/crypto.ts` | 3 |
| CF-03 | `CORS_ORIGINS` unset → empty array → all origins allowed with credentials | `config/index.ts` | 31–34 |

### P1

| # | Title | File | Line |
|---|-------|------|------|
| CF-04 | `MONGODB_URI` unset in production → only `console.warn`, falls back to localhost silently | `config/index.ts` | 16–18 |
| CF-05 | `NEXT_PUBLIC_API_KEY` falls back to `'dashboard-key'` | `dashboard/lib/api-config.ts` | 10 |
| CF-06 | PORT default `3001` in code vs `3000` in render.yaml, docs, and extension hardcoded URL | `config/index.ts` vs `render.yaml` | — |
| CF-07 | `QUEUE_CONCURRENCY` default `50` in code vs `5` in env.example and all deployments | `config/index.ts` | 66 |
| CF-08 | Worker has no `.env.example` — operators have no reference for required env vars | `apps/worker/` | — |
| CF-09 | CI uses `npm ci` in a pnpm monorepo — every single CI job fails on install | `.github/workflows/ci.yml` | multiple |
| CF-10 | CI references non-existent test scripts: `test:unit`, `test:integration`, `test:api`, `test:performance` | `.github/workflows/ci.yml` | multiple |

### P2

| # | Title | File |
|---|-------|------|
| CF-11 | CI references `validators/multi-llm-ensemble` package that doesn't exist on disk | `.github/workflows/ci.yml` |
| CF-12 | Newman Postman collection `tests/postman/api-collection.json` referenced in CI but doesn't exist | `.github/workflows/ci.yml` |
| CF-13 | `pnpm-workspace.yaml` includes dashboard but `package.json.workspaces` excludes it — inconsistent | `pnpm-workspace.yaml` vs `package.json` |
| CF-14 | Render deploys from branch `Dashboard`, not `main` or `master` | `render.yaml` |
| CF-15 | 4 numbered `pnpm-lock.yaml` variants committed to git | root directory |
| CF-16 | Cline `dist-autofix/*.cjs` build artifacts committed and modified on working tree | `cline-main/cline-main/dist-autofix/` |

---

## CATEGORY 9 — Architecture / Structural Problems

### P1

| # | Title | Impact |
|---|-------|--------|
| AR-01 | Worker imports `@ai-validator/api` at runtime — worker is not self-contained, must build API first | Worker startup fails if API not built |
| AR-02 | `BillingService` entirely in-memory — all subscription/usage data lost on every restart | Billing split-brain; dashboard shows stale data |
| AR-03 | `AnalyticsService` entirely in-memory — all analytics data lost on every restart | Analytics dashboard always empty after restart |
| AR-04 | `ValidationCache` in-memory per-process — not shared between API and 3 worker processes | Cache hit rate near-zero in multi-process deployment |
| AR-05 | Monitoring alerts reference `bullmq_*` Prometheus metrics — Agenda used, not BullMQ, alerts never fire | Worker queue backlog goes undetected |

### P2

| # | Title | Impact |
|---|-------|--------|
| AR-06 | README and SETUP_GUIDE document BullMQ/Redis — actual implementation is Agenda/DiskCache | Operators provision Redis unnecessarily |
| AR-07 | Root `package.json` has production AI SDKs + tree-sitter as workspace-root deps | Version conflicts; bloated builds for dashboard and extension |
| AR-08 | Turborepo: `cache:true` on `start` (persistent) and `clean` tasks — both are wrong | `clean` may be skipped; `start` caching warning |
| AR-09 | 13 built `.vsix` extension binaries committed to git | Repository bloat; binaries in git history |
| AR-10 | 50+ ad-hoc test/debug scripts committed at root | Repo noise; some contain hardcoded URLs and credentials |
| AR-11 | Cline fork not isolated — plain directory, not submodule or workspace package | No upstream patch tracking; full Cline dep tree duplicated |
| AR-12 | `UserConcurrencyService` opens separate `MongoClient` independent of Mongoose — two connection pools | Double connection count to MongoDB under load |
| AR-13 | `ValidationStreamManager` max 100 sessions throws raw `Error` — no 503, no graceful degradation | Unhandled exception under load |
| AR-14 | `logs/` directory at repo root — Winston writes log files there, may contain PII if committed | User request data in git history |

---

## Top 10 Most Critical (Fix First)

| Priority | Bug | Why Immediate |
|---------|-----|---------------|
| 1 | **S-06** CORS reflects all origins | Any website can steal logged-in user's tokens right now |
| 2 | **S-04** WebSocket accepts any string as API key | Authentication completely bypassed on real-time channel |
| 3 | **S-11** `/validate/discover` unauthenticated | Server filesystem enumeration open to the public |
| 4 | **S-05** JWT secret known default | Anyone can forge admin tokens in non-prod environments |
| 5 | **S-17** Autofix singleton — user A can write to user B's files | Cross-user file corruption |
| 6 | **S-01** PesaPal IPN no auth | Fraudulent plan upgrades, revenue loss |
| 7 | **S-07** BYOK keys in plaintext in DB | All users' OpenAI/Anthropic keys exposed on DB breach |
| 8 | **S-12** Stream status/delete unauthenticated | Anyone can read validation output or cancel sessions |
| 9 | **CF-01** JWT fallback secret | Token forgery in staging/CI |
| 10 | **S-13** No rate limiting on login | Unlimited brute force on all accounts |
