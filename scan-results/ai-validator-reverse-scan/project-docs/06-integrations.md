# Integrations Document — Villa Code (AI Validator)

> Evidence source: discovery phase 07. Scan date 2026-06-12.

---

## 1. PesaPal — Payment Processor

**What it is**: East African online payment gateway (Kenya/Uganda/Tanzania/Rwanda). Supports M-Pesa, credit/debit cards, and bank transfers under a unified API v3.

**Files**: `apps/api/src/services/PesaPalService.ts`, `apps/api/src/routes/plan.ts`, `apps/api/src/models/PendingPayment.ts`

**Environment variables**:
| Variable | Purpose |
|----------|---------|
| `PESAPAL_CONSUMER_KEY` | OAuth consumer key |
| `PESAPAL_CONSUMER_SECRET` | OAuth consumer secret |
| `PESAPAL_IPN_URL` | Public URL PesaPal GET-calls for payment notifications |
| `PESAPAL_ENV` | `production` → `pay.pesapal.com/v3`; else sandbox `cybqa.pesapal.com/pesapalv3` |
| `DASHBOARD_URL` | Redirect URL after payment (default: `http://localhost:3001`) |

**Payment flow**:
1. `POST /api/v1/plan/upgrade` (authenticated) → PesaPalService.getToken() → cache 4 min
2. → PesaPalService.getIpnId() → register IPN URL → cache for process lifetime
3. → PesaPalService.submitOrder() → returns `{ orderTrackingId, redirectUrl }`
4. → PendingPayment.create() → store pending record (TTL 24h)
5. → Response: `{ paymentUrl }` → user redirected to PesaPal hosted page
6. User completes payment on PesaPal
7. PesaPal GET-calls `PESAPAL_IPN_URL?orderTrackingId=...&pesapalNotificationType=...`
8. Handler: immediately 200 OK → getTransactionStatus() → if COMPLETED:
   - `PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } })`
   - `User.findByIdAndUpdate(userId, { plan: targetPlan })`
   - `CreditService.setPlan(userId, targetPlan)`
   - `pending.paidAt = new Date(); pending.save()`
9. Dashboard polls `GET /api/v1/plan/verify/:orderTrackingId` until `paidAt` is set

**Security issues**:
- IPN endpoint has no signature verification, no IP allowlist, no auth — P0
- IPN idempotency guard (`paidAt` check) is not atomic — TOCTOU allows double-upgrade under concurrent IPN deliveries
- Card data (`number`, `cvv`, `expiry`) flows through API server body to PesaPal — expands PCI DSS scope
- No timeout on `pesapalFetch()` HTTP calls — can hang indefinitely

**Error handling**: Errors logged, not surfaced to client. No retry on IPN failure.

---

## 2. Email — Nodemailer SMTP

**Files**: `apps/api/src/services/EmailService.ts`

**Environment variables**:
| Variable | Purpose |
|----------|---------|
| `SMTP_HOST` | SMTP server hostname |
| `SMTP_PORT` | Port (default 587) |
| `SMTP_SECURE` | `"true"` = TLS; else STARTTLS |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password |
| `SMTP_FROM` | From address (fallback: `SMTP_USER`) |

**Templates implemented**:
| Method | Trigger | To | Subject |
|--------|---------|-----|---------|
| `sendVerificationCode(email, code)` | Registration | User | `Verify your email — AI Validator` |
| `sendIssueReport(opts)` | User feedback form | Admin (`SMTP_USER`) | `[{type}] {title}` |

**Missing templates**: Welcome email, plan upgrade confirmation, payment receipt, password reset.

**Error handling**: Throws on SMTP failure. Callers must catch. No retry built in.

---

## 3. AI Providers — OpenRouter / Anthropic

**Environment variables**:
| Variable | Purpose |
|----------|---------|
| `PLATFORM_PROVIDER` | `openrouter` (default) or `anthropic` |
| `PLATFORM_API_KEY` | Key for selected provider |
| `PLATFORM_BASE_URL` | API base URL (default `https://openrouter.ai/api/v1`) |
| `PLATFORM_MODEL` | Model ID (default `anthropic/claude-3.5-sonnet` for agent; `deepseek/deepseek-v4-flash` for autofix) |
| `ANTHROPIC_API_KEY` | Direct Anthropic key (used by health check + some validators) |

**Security**: Keys read from env vars — no hardcoding found in source. BYOK keys: never persisted to MongoDB (stripped before job enqueue); used inline only.

**Issue**: No timeout on outbound AI fetch() calls — hangs indefinitely if provider is slow.

**Agent routing** (`POST /api/v1/agent/plan`): Calls platform provider to route user queries to appropriate validation scope. Falls back to `{ scope: "none", fallback: true }` on errors.

---

## 4. GitHub PR Review Integration

**Files**: `apps/api/src/integrations/github-pr-review/` (10 files, self-contained — zero host project imports)

**Activation**: Only mounted when `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_WEBHOOK_SECRET` are all set.

**Events handled**: `pull_request` (opened, synchronize, reopened)

**Webhook security**: HMAC-SHA256 signature verification against `GITHUB_WEBHOOK_SECRET`. **RISK**: `GITHUB_WEBHOOK_SKIP_VERIFY=true` env var disables all verification — only a log warning is emitted; no startup block in production.

**PR review flow**:
1. GitHub sends `pull_request` event
2. Handler verifies HMAC signature
3. Fetches changed files via GitHub API (GitHub App JWT auth)
4. Calls Villa Code validation on changed files
5. Posts inline review comments back to PR

---

## 5. Autofix — Cline Fork

**Files**:
- `apps/api/src/integrations/autofix/router.ts` — HTTP endpoints
- `apps/api/src/integrations/autofix/cline-engine.ts` — Cline StateManager config
- `cline-main/cline-main/src/autofix-entry.ts` — Villa-specific Cline entry point
- `cline-main/cline-main/dist-autofix/autofix-entry.cjs` — built bundle (loaded at runtime)

**How it works**:
1. `POST /api/v1/autofix` (authenticated) with `{ workspaceRoot, taskDescription, filePaths }`
2. API resolves `workspaceRoot` via `path.resolve()` — **no sandbox validation** (P0)
3. Creates Cline StateManager with AI config (`PLATFORM_PROVIDER`, `PLATFORM_API_KEY`, `PLATFORM_MODEL`)
4. Calls `autofix-entry.cjs` which runs Cline with `yoloModeToggled=true` (all file edits auto-approved)
5. Cline applies AI-generated file patches via `DiffViewProvider` and `FileEditProvider`
6. Returns `{ taskId }` immediately; client polls `GET /api/v1/autofix/:taskId/status`

**Current status — BROKEN**: Three bugs cause file changes to revert:
1. `host-provider-standalone.ts`: workspace path cleared inside `initTask()`
2. `FileEditProvider.saveDocument()`: returns false for empty-string content
3. `DiffViewProvider.saveChanges()`: ignores `saveDocument()` return value — proceeds on failure

**Security risk**: `workspaceRoot` from request body → `path.resolve()` with no containment check. Authenticated user can write to any path on the server.

**External code map (cline-main scoped scan)**:
- Upstream: `github.com/cline/cline` v3.74.0 (Apache-2.0)
- Included as: embedded directory (not submodule, not workspace package)
- Host files that use it: `apps/api/src/integrations/autofix/router.ts`, `cline-engine.ts`
- Functions called: `autofix-entry.ts` exports (via CJS bundle)
- Intentionally unscanned: all cline-main files outside `src/autofix-entry.ts`, `src/hosts/host-provider-standalone.ts`, `src/core/controller/index.ts`, `src/core/task/index.ts`, `src/integrations/editor/DiffViewProvider.ts`, `src/integrations/editor/FileEditProvider.ts`, `src/utils/path.ts` — reason: not in the autofix call chain used by the host project

---

## 6. Queue & Worker — Agenda.js + MongoDB

**Note**: README and SETUP_GUIDE document BullMQ + Redis — this is **incorrect**. The actual implementation uses Agenda.js with MongoDB as the backing store.

**Files**: `apps/api/src/services/QueueService.ts`, `apps/worker/src/worker.ts`

**Job lifecycle**:
1. API: `QueueService.enqueue(jobData)` → `agenda.now('ai-validation', data)`
2. MongoDB: job stored in `agendaJobs` collection
3. Worker: Agenda polls every 1 second (`AGENDA_POLL_INTERVAL`)
4. Worker: picks up job, calls `Orchestrator.run()`
5. Worker: marks job complete; writes `ValidationResult` documents to MongoDB
6. API (for sync): polling loop (200ms) reads job status from MongoDB

**Concurrency**: `AGENDA_CONCURRENCY` per process (default 5). 3 worker processes = 15 total parallel jobs.

**Configuration risk**: `QUEUE_CONCURRENCY` config defaults to 50 in code but env example says 5 — unset deployments run at 10× intended throughput.

**No retry configuration found** beyond Agenda's default (3 attempts).

---

## 7. Redis — Removed, Not Replaced

Redis was intentionally removed from the stack. There is no Redis dependency in any `package.json`.

However:
- `ValidationCache` (in-memory) and rate limiters have comments saying "use Redis in production"
- `monitoring/alerts/application.yml` has BullMQ alert rules that reference Redis metrics (will never fire)
- README and SETUP_GUIDE still document Redis as a prerequisite

**Impact**: In-memory caches are not shared between the API process and 3 worker processes. Cache hit rates will be lower than expected for multi-process deployments.

---

## 8. cursor-villa-bridge

**Path**: `cursor-villa-bridge/` (root level)

Contents not fully scanned. Purpose appears to be a bridge adapter for the Cursor IDE integration. Not in `pnpm-workspace.yaml`. Status unclear — may be dead code or early-stage work.
