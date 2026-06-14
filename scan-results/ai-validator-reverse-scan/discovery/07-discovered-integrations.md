# Phase 7 — External Integrations & Cloned Repos

**Scan date:** 2026-06-12
**Scope:** All integration surfaces — payment, email, AI providers, GitHub, autofix (Cline), queue/worker, Redis

---

## Table of Contents

1. [PesaPal Payment Integration](#1-pesapal-payment-integration)
2. [Email Service](#2-email-service)
3. [AI Provider Integration (OpenAI / Anthropic / OpenRouter)](#3-ai-provider-integration)
4. [GitHub PR Review Integration](#4-github-pr-review-integration)
5. [Autofix / Cline-Main Integration](#5-autofix--cline-main-integration)
6. [Queue & Worker (Agenda / MongoDB)](#6-queue--worker-agenda--mongodb)
7. [Redis Usage Audit](#7-redis-usage-audit)
8. [Cline-Main External Code Map](#8-cline-main-external-code-map)
9. [cursor-villa-bridge](#9-cursor-villa-bridge)
10. [Flags & Findings](#10-flags--findings)

---

## 1. PesaPal Payment Integration

### What It Is

PesaPal is an East African online payment processor (Kenya/Uganda/Tanzania). It is the sole payment gateway used for plan upgrades. It supports M-Pesa, credit cards, and bank transfers under a unified API (v3).

### Files

- `apps/api/src/services/PesaPalService.ts` — all PesaPal HTTP calls
- `apps/api/src/routes/plan.ts` — routes that use the service (upgrade, IPN, verify)
- `apps/api/src/models/PendingPayment.ts` — persisted payment state

### Environment Variables

| Variable | Purpose |
|---|---|
| `PESAPAL_CONSUMER_KEY` | OAuth consumer key |
| `PESAPAL_CONSUMER_SECRET` | OAuth consumer secret |
| `PESAPAL_IPN_URL` | Public URL PesaPal will GET for payment notifications |
| `PESAPAL_ENV` | `production` → `pay.pesapal.com/v3`; anything else → sandbox `cybqa.pesapal.com/pesapalv3` |
| `DASHBOARD_URL` | Redirect URL after payment (defaults to `http://localhost:3001`) |

### Full Payment Flow

```
POST /api/v1/plan/upgrade (authenticated)
  │
  ├─ PesaPalService.getToken()         → POST /api/Auth/RequestToken
  │   (cached 4 min; tokens expire 5 min)
  │
  ├─ PesaPalService.getIpnId(token)    → POST /api/URLSetup/RegisterIPN
  │   (cached for process lifetime)
  │
  ├─ PesaPalService.submitOrder(...)   → POST /api/Transactions/SubmitOrderRequest
  │   Returns: { orderTrackingId, redirectUrl }
  │
  ├─ PendingPayment.create({userId, targetPlan, orderTrackingId, amount, currency})
  │
  └─ Response: { orderTrackingId, paymentUrl }
       paymentUrl = https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=…

User completes payment on PesaPal hosted page
  │
  ▼
GET /api/v1/plan/ipn?orderTrackingId=…&pesapalNotificationType=…   (IPN webhook, no auth)
  │
  ├─ Immediately 200 OK (acknowledges PesaPal before any processing)
  │
  ├─ PesaPalService.getTransactionStatus(token, orderTrackingId)
  │    → GET /api/Transactions/GetTransactionStatus?orderTrackingId=…
  │
  ├─ if status === "COMPLETED":
  │    PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } })
  │    User.findByIdAndUpdate(userId, { plan: targetPlan })
  │    CreditService.setPlan(userId, targetPlan)
  │    pending.paidAt = new Date()
  │    pending.save()
  │
  └─ (errors logged, not surfaced)

GET /api/v1/plan/verify/:orderTrackingId (authenticated, dashboard polled)
  │
  ├─ PendingPayment.findOne({ orderTrackingId, userId })
  ├─ if pending.paidAt → return { status: "completed", plan }
  ├─ else call PesaPalService.getTransactionStatus() again
  └─ if COMPLETED → apply upgrade (same as IPN path)
```

### Idempotency Logic

The IPN handler uses `PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } })` before applying the upgrade. This means if a second IPN fires (PesaPal retries), `pending.paidAt` is already set and the `findOne` returns null — the upgrade is NOT applied twice. **This guard is correct for MongoDB but is not atomic** (TOCTOU: two simultaneous IPN deliveries could both pass the `findOne` before either sets `paidAt`).

### Signature / HMAC Verification

**None.** PesaPal's IPN notification type is `"GET"` — a plain querystring callback. PesaPal v3 does not sign GET IPN callbacks with HMAC; the webhook trust model relies on: (a) the IPN URL being private knowledge, and (b) the handler re-querying PesaPal for the actual status via `getTransactionStatus`. This is PesaPal's documented design for GET-type IPN. The status re-query is present and correct.

### HTTP Client

Uses a custom `pesapalFetch()` based on Node's raw `https`/`http` module. **No timeout is set** on the underlying `http.request` — if PesaPal is slow, the request hangs indefinitely. DNS is forced to `ipv4first` (comment says it fixes resolution failures on Windows). The client correctly carries `Authorization: Bearer <token>`.

Card data (`number`, `cvv`, `expiry_month`, `expiry_year`, `name`) flows through the API server body — the server acts as a PCI data passthrough to PesaPal. This is a significant compliance scope expansion.

---

## 2. Email Service

### Provider

Nodemailer via SMTP. No ESP SDK (SendGrid, Mailgun, etc.) — pure SMTP. Configuration is 100% environment-variable-driven, no hardcoded credentials.

### Environment Variables

| Variable | Purpose |
|---|---|
| `SMTP_HOST` | SMTP server hostname |
| `SMTP_PORT` | Port (default 587) |
| `SMTP_SECURE` | `"true"` → TLS on connect; else STARTTLS |
| `SMTP_USER` | SMTP username / auth |
| `SMTP_PASS` | SMTP password |
| `SMTP_FROM` | From address (falls back to `SMTP_USER`) |

### File

`apps/api/src/services/EmailService.ts`

### Templates & Triggers

| Method | Trigger | Recipient | Subject Pattern |
|---|---|---|---|
| `sendVerificationCode(email, code)` | Email verification during signup | User | `Verify your email — AI Validator` |
| `sendIssueReport(opts)` | User submits a bug/feedback report | Admin (`SMTP_USER` address) | `[${typeLabel}] ${title}` |

Both are inline HTML strings — no templating engine. HTML entities are partially escaped (`opts.description.replace(/</g, '&lt;')`) in the issue report body.

### Error Handling

Both methods are `async` and throw on SMTP failure. Callers are responsible for catching. No retry logic is built into the service.

### Missing

No `sendPasswordReset`, no `sendPlanUpgradeConfirmation`, no `sendWelcome` — these are absent.

---

## 3. AI Provider Integration

### Files

- `apps/api/src/routes/agent.ts` — CLI routing agent endpoint
- `apps/api/src/integrations/autofix/cline-engine.ts` — autofix provider config
- `apps/api/src/orchestrator/index.ts` — main validation orchestration (referenced by grep)
- `apps/api/src/config/index.ts` — config (has `ANTHROPIC_API_KEY` env reference)

### Providers Used

The system supports three AI provider paths, controlled by environment variables:

| Env | Purpose |
|---|---|
| `PLATFORM_PROVIDER` | `"openrouter"` (default) or `"anthropic"` |
| `PLATFORM_API_KEY` | Key for the platform provider |
| `PLATFORM_BASE_URL` | API base URL (default `https://openrouter.ai/api/v1`) |
| `PLATFORM_MODEL` | Model ID (default `anthropic/claude-3.5-sonnet` for agent; `deepseek/deepseek-v4-flash` for autofix) |
| `ANTHROPIC_API_KEY` | Anthropic direct key (used by health check + validators) |

### API Key Management

- Keys are read from environment variables — **no hardcoding found in source**.
- `QueueService.computeJobData()` explicitly strips `apiKey` from job data before persisting to MongoDB: `const { apiKey, ...safeData } = data as any`. Instead it records the boolean flag `isByok`.
- BYOK (bring-your-own-key) flow: the user's key is never stored; it is used inline in the validation request and discarded.
- Health endpoint leaks the fact of key presence: `claude: !!process.env.ANTHROPIC_API_KEY` — a boolean, not the key itself.

### Agent Route (`POST /api/v1/agent/plan`)

- Accepts user message + candidate file list
- Builds a system prompt instructing the model to return a routing JSON (`scope`, `paths`, `patterns`, `reply`)
- Calls the platform provider (Anthropic format or OpenAI-compatible format)
- No timeout on `fetch()` calls — if the AI provider is slow, the HTTP request hangs
- Falls back to `{ scope: "none", fallback: true }` on errors — callers degrade gracefully

### Autofix AI Config (cline-engine.ts)

```
PLATFORM_PROVIDER → openrouter (default)
PLATFORM_API_KEY  → OpenRouter key
PLATFORM_MODEL    → deepseek/deepseek-v4-flash (default)
```

Config is injected into the Cline StateManager via `stateManager.setApiConfiguration(apiConfig)` during boot.

---

## 4. GitHub PR Review Integration

### Location

`apps/api/src/integrations/github-pr-review/` — self-contained module (10 files, zero project-specific imports).

The module is described in its README as "portable" — designed to be copied to any Express project.

### Environment Variables

| Variable | Purpose |
|---|---|
| `GITHUB_APP_ID` | Numeric GitHub App ID |
| `GITHUB_APP_PRIVATE_KEY` | RSA PEM private key for JWT signing |
| `GITHUB_WEBHOOK_SECRET` | HMAC secret for webhook verification |
| `GITHUB_WEBHOOK_SKIP_VERIFY` | `"true"` skips HMAC — dev-only escape hatch |

### How It Is Wired Into the Host

`apps/api/src/routes/index.ts` imports `createGitHubPRReviewer` and mounts the router at `/api/github-pr`. The `validate` function injected into the reviewer is `prValidateBridge` (`apps/api/src/integrations/pr-validate-bridge.ts`), which calls `orchestrateValidation()` then `mapIssuesToFindings()`.

### Complete PR Review Flow

```
PR opened/updated/reopened/ready_for_review on installed repo
  │
  ▼
POST {host}/api/github-pr/webhook          (no auth; HMAC verified)
  │
  ├─ verifyGitHubSignature(webhookSecret, X-Hub-Signature-256, rawBody)
  │   → crypto.timingSafeEqual — timing-safe comparison
  │   → reject with 401 on mismatch
  │
  ├─ if event == "ping" → 200 pong (return)
  ├─ if event != "pull_request" → 200 ignored (return)
  ├─ if action not in {opened, synchronize, reopened, ready_for_review} → 200 ignored (return)
  │
  ├─ 200 OK { queued: true }   ← fast ack (GitHub retries if > ~10s)
  │
  └─ InProcessQueue.enqueue(job)  → coalesces by (repo, PR): drops older entry, keeps newest
       │
       ▼
  InProcessQueue.drain() — serial, one job at a time
       │
       ▼
  runPRReview(cfg, { installationId, repoFullName, prNumber })
       │
       ├─ getInstallationToken()      → mint App JWT (RS256) → POST GitHub /app/installations/{id}/access_tokens
       │   (tokens cached 1h, refreshed 5min before expiry)
       │
       ├─ GET /repos/{o}/{r}/pulls/{n}             → PR metadata
       │
       ├─ createCheckRun("in_progress")             → visible in PR within ~1s
       │
       ├─ GET /repos/{o}/{r}/pulls/{n}/files        → paginated (up to 300 files / 3 pages)
       │
       ├─ For each file (skip: removed, lockfiles, binary, no-patch, too-large >256KB):
       │    ├─ GET /repos/{o}/{r}/contents/{path}?ref={headSha}  → file content (base64)
       │    ├─ extractCommentableLines(patch) → Set<number> of in-diff lines
       │    ├─ cfg.validate({ path, content, changedLines, repo, baseBranch, headBranch, prNumber })
       │    │   → prValidateBridge → orchestrateValidation() → mapIssuesToFindings()
       │    ├─ filter findings to lines in commentable set
       │    └─ collapse multi-line spans that leave the hunk
       │
       ├─ formatReview() → inlineComments + reviewBody + checkConclusion
       │
       ├─ POST /repos/{o}/{r}/pulls/{n}/reviews     → inline comments + summary
       │   (fallback: summary-only review if inline post fails)
       │
       └─ PATCH /repos/{o}/{r}/check-runs/{id}      → completed (success/failure/neutral)
```

### Webhook Signature Verification

HMAC-SHA256 with `crypto.timingSafeEqual` — correctly implemented. Escape hatch `GITHUB_WEBHOOK_SKIP_VERIFY=true` is warned loudly in logs but still allows bypass — a risk if accidentally left set in production.

### Events Handled

`pull_request` with actions: `opened`, `synchronize`, `reopened`, `ready_for_review`. All others are 200-ignored.

### Authentication

GitHub App JWT + installation token. No Octokit — custom `fetch`-based client. No timeout on any `fetch` call.

### Queue Type

In-process FIFO (`InProcessQueue`). Coalesces by `(repoFullName, prNumber)` — only the latest SHA matters. Serial processing — prevents overlapping reviews for the same PR. **Not durable: server restart loses in-flight jobs.** README explicitly notes this as a known limitation.

### Bridge to Validator

`pr-validate-bridge.ts` calls `orchestrateValidation()` with `userId: 'github-pr-reviewer'` and `userPlan: 'pro'` (hardcoded). This bypasses credit deduction and concurrency checks for PR review.

`pr-finding-mapper.ts` performs content-anchored line number correction: AI-reported line numbers are ignored in favour of locating the exact quoted code block in the file, then checking that location against the diff. Findings whose real code location is outside the diff are dropped (not misanchored).

---

## 5. Autofix / Cline-Main Integration

### Overview

The autofix pipeline uses a locally cloned fork of the Cline VSCode extension as a headless AI coding agent. Cline receives a prompt describing a code issue and uses the `write_to_file` tool to apply the fix to disk.

### Files

| File | Role |
|---|---|
| `apps/api/src/integrations/autofix/router.ts` | 6 HTTP endpoints |
| `apps/api/src/integrations/autofix/cline-engine.ts` | Boots Cline from pre-compiled bundle |
| `apps/api/src/integrations/autofix/snapshot-store.ts` | In-memory + disk snapshot of pre-fix file content |
| `apps/api/src/integrations/autofix/types.ts` | TypeScript interfaces |
| `apps/api/src/integrations/autofix/index.ts` | Re-export barrel |
| `cline-main/cline-main/src/autofix-entry.ts` | Bundle entry: exports Controller, HostProvider, StateManager, Logger |
| `cline-main/cline-main/src/hosts/host-provider-standalone.ts` | Headless VS Code stub |
| `cline-main/cline-main/dist-autofix/autofix-entry.cjs` | Pre-compiled 42MB bundle |

### Precise Data Flow

```
POST /api/v1/autofix (authenticated)
  Body: { workspaceRoot: string, issue: AutofixIssue }
  │
  ├─ Validate: workspaceRoot, issue.file, issue.message required
  │
  ├─ path.resolve(workspaceRoot) → resolvedRoot
  │
  ├─ safeReadFile(resolvedRoot + "/" + issue.file) → fileContent
  │
  ├─ Short-circuit: if suggestedFix.replacement already present in file → return alreadyResolved
  │
  ├─ getClineController()   [idempotent boot, first call only]
  │   ├─ Module._load(dist-autofix/autofix-entry.cjs)   ← bypasses ts-node via Module._load
  │   ├─ HostProvider.initialize()
  │   ├─ Logger.subscribe(msg => logger.info/warn)
  │   ├─ ClineEndpoint.initialize(process.cwd())
  │   ├─ StateManager.initialize(storage)
  │   ├─ stateManager.setApiConfiguration({ apiProvider, openRouterApiKey/apiKey, model })
  │   │   (from env: PLATFORM_PROVIDER, PLATFORM_API_KEY, PLATFORM_MODEL)
  │   └─ new Controller({ stateManager })
  │
  ├─ setWorkspace(resolvedRoot) → HostProvider.overrideWorkspacePaths([resolvedRoot])
  │
  ├─ stateManager.setGlobalState('yoloModeToggled', true)   ← bypass path checks
  │
  ├─ Build autofixSettings: spread existing autoApprovalSettings + editFiles: true
  │
  ├─ Build prompt: includes issue JSON + file content + tool guidance
  │   (files ≤6000 chars → write_to_file; larger → replace_in_file)
  │
  ├─ controller.initTask(prompt, undefined, undefined, undefined, autofixSettings, resolvedRoot)
  │   ← resolvedRoot passed as 6th arg cwdOverride (added after AUTOFIX_FIX_PROMPT.md)
  │
  ├─ setSnapshot(key, { filePath, before: fileContent })   ← saved to tmpdir JSON
  │
  └─ Response: { taskId, workspaceId }

  [Cline runs asynchronously — calls AI model, uses write_to_file tool, edits file on disk]

GET /autofix/:taskId/status
  → controller.task.taskState: isStreaming, didEditFile, consecutiveMistakeCount
  → last 10 clineMessages (truncated to 300 chars each)

GET /autofix/:taskId/diff?workspaceId=&file=&workspaceRoot=
  → snapshot.before vs current file content
  → uses diff package from cline-main/node_modules (fallback: manual +/- markers)

POST /autofix/:taskId/accept
  → deleteSnapshot(key)

POST /autofix/:taskId/reject
  → safeWriteFile(absoluteFile, snapshot.before)  ← restores original
  → deleteSnapshot(key)
```

### Snapshot Store

Snapshots are stored in a `Map<key, {filePath, before}>` in memory AND persisted to `{os.tmpdir()}/villa-autofix-snapshots.json` for crash recovery. Key format: `${workspaceId}::${taskId}::${filePath}`. `workspaceId` is a 16-char base64 slice of the workspace root path.

### Known Bugs (Active Work In Progress — documented in AUTOFIX_HANDOFF.md, AUTOFIX_FIX_PROMPT.md, AUTOFIX_REVERT_FIX.md)

Three documented bugs are actively being worked on:

**Bug 1 — Workspace path cleared inside `initTask`:** `detectWorkspaceRoots()` inside `setupWorkspaceManager` overwrites the `HostProvider.overrideWorkspacePaths()` call made before `initTask`. Fix: add `cwdOverride` 6th parameter to `initTask()` and re-apply the override inside the method, AFTER `setupWorkspaceManager`.

**Bug 2 — `FileEditProvider.saveDocument()` silent failure:** `!this.documentContent` is truthy for empty string `""`, causing a premature `return false` that the caller ignores. Working fix: change to strict `=== undefined` check.

**Bug 3 — `DiffViewProvider.saveChanges()` ignores saveDocument() return value:** When `saveDocument()` returns false, the code proceeds as if the write succeeded, then catch block triggers revert 3.5 seconds later. Fix: check return value and throw.

---

## 6. Queue & Worker (Agenda / MongoDB)

### Technology

**Agenda** (MongoDB-backed job queue) — NOT BullMQ/Redis. Agenda stores jobs as MongoDB documents in the `agendaJobs` collection.

### Files

| File | Role |
|---|---|
| `apps/api/src/services/QueueService.ts` | API-side: enqueue jobs, query status/result |
| `apps/worker/src/worker.ts` | Worker process: Agenda + job handler |

### Job Types

Only one Agenda job type is defined: `"ai-validation"`.

### Job Data Shape (`AIJobData`)

```typescript
{
  userId, userPlan, requestId, content, fileName, fileType, language,
  model, isByok, estimatedTokens, options,
  // result populated by worker after completion
}
```

`apiKey` is explicitly stripped by `QueueService.computeJobData()` before the job is persisted.

### Worker Processing Flow

```
Agenda polls MongoDB every 5s (AGENDA_POLL_INTERVAL) for jobs where nextRunAt <= now
  │
  ├─ Lock job (lockLifetime: 2 min)
  │
  ├─ await validatorsInitPromise  ← waits for validators to load (~25s on cold start)
  │
  ├─ Concurrency slot acquisition: userConcurrencyService.acquireSlot()
  │   Retried up to 6 times × 5s intervals = 30s before giving up
  │   On failure: throw Error → job marked failed by Agenda
  │
  ├─ ValidationCache.get(cacheKey)
  │   On hit: write result to job.attrs.data.result, save, return immediately
  │
  ├─ orchestrateValidation({ content, fileName, language, preferences, mode: 'async', userId })
  │
  ├─ ValidationCache.set(cacheKey, result)
  │
  ├─ If !isByok && tokensUsed > 0: CreditService.deductActual(userId, tokensUsed)
  │   (credit failure is caught + logged, does NOT fail the job)
  │
  ├─ job.attrs.data.result = { success: true, result, creditsUsed: tokensUsed }
  ├─ job.save()
  │
  └─ finally: userConcurrencyService.releaseSlot(userId, leaseId)
```

### Retry Strategy

Agenda's default retry is **zero retries** unless explicitly configured with `job.attempts(n)`. The worker does NOT call `job.attempts()`. If the job throws (e.g., AI API error, orchestrator throws), Agenda marks it `failedAt` and does not retry. Only the concurrency-slot wait (30s, 6 attempts) is an internal retry.

### Concurrency

`AGENDA_CONCURRENCY` env var controls `defaultConcurrency` (default 5 simultaneous jobs). Validators are loaded once at startup; the promise is awaited by each job handler.

### Job Status Polling

The API (via `QueueService.getJobStatus`) queries MongoDB for the job by `data.requestId` and derives status from Agenda fields: `failedAt`, `lastFinishedAt`, `lockedAt`. The result is stored on `job.attrs.data.result` and read back by `getJobResult`.

### Queue Statistics

`getQueueStats()` reads ALL jobs from MongoDB — no index — which would be expensive at scale.

---

## 7. Redis Usage Audit

### Summary: Redis Is NOT Used in Production Code

Despite the tech stack description mentioning Redis, the current codebase has **replaced Redis with in-memory alternatives**.

| Concern | Implementation | Location |
|---|---|---|
| Validation caching | In-memory `Map` (1000-entry LRU, 1h TTL) | `ValidationCache.ts` — comment: "use Redis in production" |
| Rate limiting | In-memory `Map` (cleanup every 60s) | `rateLimit.ts` — comment: "use Redis in production" |
| Job queuing | MongoDB via Agenda | `QueueService.ts` + `worker.ts` |
| Sessions | JWT (stateless) | No Redis session store |
| GitHub PR queue | In-process array (`InProcessQueue`) | `github-pr-review/webhook-router.ts` |
| Health check | Reports `cache: true, // No longer using Redis cache` | `health.ts` |

Redis appears in `apps/api/src/orchestrator/index.ts` and `apps/api/src/routes/usage.ts` — likely for DiskCache or a Redis-backed rate counter that was removed. The grep on `redis|Redis|ioredis` in those files needs follow-up but based on health.ts and ValidationCache comments, Redis was intentionally removed.

**Impact:** All caching and rate limiting state is lost on process restart. Rate limiting is not shared between API instances (not horizontally scalable). Validation cache is not shared between API and worker processes.

---

## 8. Cline-Main External Code Map

### Repo Identity

| Attribute | Value |
|---|---|
| Package name | `claude-dev` |
| Display name | Cline |
| Version | **3.74.0** |
| License | Apache-2.0 |
| Publisher | saoudrizwan |
| Repository | https://github.com/cline/cline |
| Description | Autonomous coding agent capable of creating/editing files, running commands |
| VS Code requirement | ^1.84.0 |

This is a fork/clone of the open-source Cline VSCode extension, repurposed for headless server-side use.

### How It Is Included

Local directory at `cline-main/cline-main/`, NOT an npm package. The host project calls it via:
1. A pre-compiled CommonJS bundle at `cline-main/cline-main/dist-autofix/autofix-entry.cjs` (~42MB).
2. Loaded at runtime by `cline-engine.ts` using `Module._load(BUNDLE)` to bypass ts-node's TypeScript hook.

### Host Files Importing / Calling Cline-Main

Only two files in `apps/` directly reference `cline-main`:

| File | What It Does |
|---|---|
| `apps/api/src/integrations/autofix/cline-engine.ts` | Loads the bundle via `Module._load`, boots `HostProvider`, `Logger`, `ClineEndpoint`, `StateManager`, `Controller` |
| `apps/api/src/integrations/autofix/router.ts` | Uses `getClineController()` and `setWorkspace()` from `cline-engine.ts`; also uses `require('path').resolve` to locate the `diff` package inside `cline-main/node_modules` |

### Exact Functions / Classes Called from Cline-Main by Host

All calls go through the compiled bundle (`autofix-entry.cjs`). Symbols used:

| Symbol | Usage |
|---|---|
| `HostProvider.initialize()` | Boot singleton |
| `HostProvider.overrideWorkspacePaths([path])` | Set workspace root for file path resolution |
| `Logger.subscribe(cb)` | Pipe cline log output to host logger |
| `ClineEndpoint.initialize(cwd)` | Init configuration endpoint |
| `createStorageContext({ workspacePath })` | Create storage for StateManager |
| `StateManager.initialize(storage)` | Load/init global state |
| `stateManager.setApiConfiguration(config)` | Inject AI provider key + model |
| `stateManager.setGlobalState(key, value)` | Set yoloModeToggled + autoApprovalSettings |
| `stateManager.getGlobalSettingsKey(key)` | Read autoApprovalSettings |
| `new Controller({ stateManager })` | Create task runner |
| `controller.initTask(prompt, ...)` | Start a Cline AI task (async) |
| `controller.task.taskId` | Read active task ID |
| `controller.task.taskState` | Read isStreaming, didEditFile, etc. |
| `controller.task.clineMessages` | Read message log |

### Security Boundary: Data Crossing Host → Cline-Main

| Data | Direction | Notes |
|---|---|---|
| `workspaceRoot` (absolute filesystem path) | Host → Cline | The directory Cline has write access to |
| `issue` (JSON: file, line, message, code, suggestedFix) | Host → Cline | Embedded in the prompt |
| `fileContent` (full file source) | Host → Cline | Embedded in the prompt; sent to external AI model |
| `PLATFORM_API_KEY` | Host → Cline StateManager | OpenRouter/Anthropic key injected at boot |
| `PLATFORM_MODEL` | Host → Cline StateManager | Model ID |
| Edited file content | Cline → Disk | Cline writes directly to filesystem (no host approval in yolo mode) |
| Task ID | Cline → Host | Returned by `controller.initTask()` |
| Task state (isStreaming, didEditFile) | Cline → Host | Polled via `controller.task.taskState` |

**Critical boundary note:** Cline is given the AI key and workspace root and runs with `yoloModeToggled=true`, meaning it has **unrestricted write access to the workspace root** with no human-in-the-loop approval. The `workspaceRoot` is client-supplied and only `path.resolve()`d — there is no check that it is within a safe sandbox.

### Intentionally Unscanned Cline-Main Areas

The following directories were NOT scanned as they are not called by the host and contain original Cline functionality unrelated to the autofix integration:

| Directory | Reason Not Scanned |
|---|---|
| `cline-main/cline-main/webview-ui/` | Frontend UI for VS Code sidebar — not used in headless mode |
| `cline-main/cline-main/src/test/` | Cline's own test suite |
| `cline-main/cline-main/src/evals/` | Cline evaluation harness |
| `cline-main/cline-main/cli/` | Cline CLI — not used |
| `cline-main/cline-main/src/services/` | Cline's internal services (MCP, browser, telemetry) — stubbed out in standalone mode |
| `cline-main/cline-main/src/shared/proto/` | Protobuf definitions — compile-time only |
| `cline-main/cline-main/dist/` | VS Code extension build — not used (autofix uses `dist-autofix/`) |
| `cline-main/cline-main/node_modules/` | Third-party dependencies — only `diff` pkg is accessed by host |

---

## 9. cursor-villa-bridge

The directory `cursor-villa-bridge/` at the repo root **does not exist** (Glob returns no files). It is referenced in the project name/context but has no files. Either it was deleted, never created, or exists only as a concept. No findings to report.

---

## 10. Flags & Findings

---

### [P0] — PesaPal IPN Non-Atomic: Race Condition Allows Duplicate Credit Grant

**File:** `apps/api/src/routes/plan.ts:185-191`
**Category:** DataIntegrity
**Finding:** The IPN handler checks `PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } })` then sets `paidAt` in a separate operation. Two concurrent IPN deliveries (PesaPal can and does retry) can both pass the `findOne` before either write completes.
**Impact:** User plan upgraded twice; potential duplicate credit grants.
**Fix:** Replace the find+update sequence with a MongoDB atomic `findOneAndUpdate` using `{ $set: { paidAt: new Date(), plan: targetPlan } }` and check `modifiedCount`. Only proceed with user/credit update if this write succeeds (i.e., `paidAt` was not already set).

---

### [P0] — Autofix Accepts Client-Supplied `workspaceRoot` Without Sandbox Validation

**File:** `apps/api/src/integrations/autofix/router.ts:64-66`
**Category:** Security
**Finding:** `workspaceRoot` is accepted from the HTTP request body and passed through `path.resolve()` with no restriction on which directories are accessible. Cline is then given write access to that resolved path with `yoloModeToggled=true` (no approval prompts).
**Impact:** An authenticated user can supply any filesystem path (e.g., `/etc`, the API source directory, `/`) and Cline will attempt to edit files there.
**Fix:** Validate that `resolvedRoot` is under an allowed prefix (e.g., a configured sandbox directory, or a per-user workspace directory). Reject requests where `resolvedRoot` does not start with the allowed base.

---

### [P0] — Autofix Sends Full File Content to External AI Model Without Consent Notice

**File:** `apps/api/src/integrations/autofix/router.ts:133-138`
**Category:** Security
**Finding:** The full content of the file being fixed is embedded in the prompt and sent to the configured AI model (OpenRouter/Anthropic). Users calling the autofix endpoint have their source code sent to a third-party AI API.
**Impact:** Confidential/proprietary code exfiltrated to third-party AI provider. GDPR/CCPA disclosure requirement.
**Fix:** Add explicit user consent UI before autofix invocation. Document the data flow in privacy policy. Offer an option to use BYOK so users control which provider receives their code.

---

### [P1] — No Timeout on Any External HTTP Call (PesaPal, GitHub, AI Providers)

**Files:**
- `apps/api/src/services/PesaPalService.ts:29-52` — raw `https.request` with no timeout
- `apps/api/src/integrations/github-pr-review/github-app-auth.ts:65-76` — `fetch()` no timeout
- `apps/api/src/integrations/github-pr-review/github-client.ts:97-111` — `fetch()` no timeout
- `apps/api/src/routes/agent.ts:83-122` — `fetch()` no timeout

**Category:** API
**Finding:** All outbound HTTP calls have no timeout. If the external service is slow or unresponsive, the request hangs indefinitely, holding an Express worker thread and eventually exhausting the connection pool.
**Impact:** A slow PesaPal, GitHub, or AI API causes cascading hangs. Under moderate load this can bring down the API process.
**Fix:** Wrap all `fetch()` calls with `AbortSignal.timeout(ms)` (Node 18+). For `pesapalFetch`, set `req.setTimeout(ms)` and call `req.destroy()` on timeout. Recommended: 15s for AI calls, 10s for PesaPal/GitHub auth, 30s for large GitHub file fetches.

---

### [P1] — PesaPal IPN Has No Signature / Secret Verification

**File:** `apps/api/src/routes/plan.ts:170-198`
**Category:** Security
**Finding:** The IPN endpoint is a public GET endpoint with no authentication and no HMAC verification. PesaPal GET-type callbacks do not include a signature. Any party that knows the URL can POST a fake `orderTrackingId` querystring and trigger a `getTransactionStatus` call.
**Impact:** While the handler re-queries PesaPal for the live status (mitigating direct fraud), an attacker can spam the endpoint causing rate-limit burns against the PesaPal API. More critically, if PesaPal's `getTransactionStatus` is spoofable in any scenario, a fake IPN + forged status could upgrade a user's plan.
**Fix:** Switch to PesaPal POST-type IPN notifications which include a `pesapalSignature` field. Alternatively, add IP allowlisting to known PesaPal server IP ranges. At minimum, add rate limiting per `orderTrackingId` to prevent spam.

---

### [P1] — GitHub Webhook Skip-Verify Escape Hatch Reachable in Production

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:101-108`
**Category:** Security
**Finding:** `GITHUB_WEBHOOK_SKIP_VERIFY=true` fully disables HMAC verification of GitHub webhook payloads. The flag is only warned about in logs — it is not blocked in non-development environments.
**Impact:** If accidentally set in production (e.g., left from a debug session), any attacker who knows the webhook URL can post arbitrary fake PR events, triggering AI validation runs against any repository.
**Fix:** Add an explicit `NODE_ENV === 'production'` guard: if `NODE_ENV` is production and `GITHUB_WEBHOOK_SKIP_VERIFY` is set, throw an error at startup rather than silently allowing it.

---

### [P1] — Three Active Bugs in Autofix Pipeline (File Write Reverted)

**Files:**
- `cline-main/cline-main/src/integrations/editor/FileEditProvider.ts` — `!this.documentContent` guard
- `cline-main/cline-main/src/integrations/editor/DiffViewProvider.ts` — `saveDocument()` return ignored
- `cline-main/cline-main/src/core/task/tools/handlers/WriteToFileToolHandler.ts` — missing `finalContent` guard
- `cline-main/cline-main/src/core/controller/index.ts` — missing `cwdOverride` parameter

**Category:** Logic
**Finding:** Documented in AUTOFIX_REVERT_FIX.md and AUTOFIX_FIX_PROMPT.md. Cline's `write_to_file` tool succeeds (writes file) but 3.5 seconds later the file is reverted to its original content because (1) `getCwd()` returns `""` causing the path to be treated as "external", (2) `saveDocument()` silently returns false and the caller proceeds as if it succeeded, (3) `finalContent === undefined` is not checked before the catch block triggers a revert.
**Impact:** Autofix feature does not work — fixes are applied then immediately undone.
**Fix:** Apply all three fixes documented in AUTOFIX_REVERT_FIX.md plus add the `cwdOverride` parameter per AUTOFIX_FIX_PROMPT.md, then rebuild the bundle.

---

### [P1] — Validation Cache Is In-Memory Only: Not Shared, Lost on Restart

**File:** `apps/api/src/services/ValidationCache.ts`
**Category:** Architecture
**Finding:** The validation cache is a process-local `Map`. It is not shared between API and worker processes. It is lost on restart. The file itself contains the comment "use Redis in production".
**Impact:** Every request to the worker is a cache miss even if the API saw the same content recently. Cache warm-up is wasted across restarts. Not scalable to multiple API instances.
**Fix:** Implement Redis-backed cache as originally intended. The `get`/`set` interface is already async — swap the `Map` for an `ioredis` client with `setex`.

---

### [P1] — Rate Limiter Is In-Memory Only: Not Shared Across Instances

**File:** `apps/api/src/middleware/rateLimit.ts`
**Category:** Architecture
**Finding:** Rate limit state is a process-local `Map`. Multiple API instances do not share limits. File comment: "use Redis in production".
**Impact:** Users can bypass rate limits by load-balanced requests hitting different instances. Free-tier users effectively get `maxRequests × instanceCount` requests per window.
**Fix:** Replace in-memory store with Redis using atomic `INCR` + `EXPIREAT` per key. ioredis `pipeline()` makes this a single round-trip.

---

### [P1] — Autofix Controller Is a Process-Global Singleton: No Per-User Isolation

**File:** `apps/api/src/integrations/autofix/cline-engine.ts:28-31`
**Category:** Architecture
**Finding:** `_controller` is a module-level singleton. `controller.task` holds the currently running task. If two users submit autofix requests concurrently, the second `controller.initTask()` will overwrite `controller.task` and the first user's `GET /status` will see the second user's task state.
**Impact:** Task status cross-contamination between users. Potential for one user's file to be edited by another user's issue prompt if task IDs are confused.
**Fix:** Instantiate a separate Controller per task (or per user session). Use a `Map<taskId, controller>` to track active tasks.

---

### [P1] — Snapshot Store Saves Arbitrary File Content to Shared tmpdir File

**File:** `apps/api/src/integrations/autofix/snapshot-store.ts:6`
**Category:** Security
**Finding:** `SNAPSHOTS_FILE = path.join(os.tmpdir(), 'villa-autofix-snapshots.json')` writes full source file contents (the "before" state) to a world-readable tmpdir JSON. On Linux, `os.tmpdir()` is typically `/tmp` with mode 1777.
**Impact:** Other local users on the same machine can read source code from other users' autofix sessions.
**Fix:** Write snapshots to a directory owned by the process user (`process.env.HOME + '/.villa-autofix'` or a configured path) with mode 0o700. Alternatively, keep snapshots in memory only (in-process for single-instance; if multi-instance is needed, use the database).

---

### [P2] — `prValidateBridge` Uses Hardcoded `userId: 'github-pr-reviewer'` and `userPlan: 'pro'`

**File:** `apps/api/src/integrations/pr-validate-bridge.ts:7-15`
**Category:** Architecture
**Finding:** The GitHub PR review bridge hardcodes `userId: 'github-pr-reviewer'` and `userPlan: 'pro' as any`. This bypasses credit deduction and uses pro-tier validators regardless of the installation's actual plan.
**Impact:** PR reviews are not billed. If an enterprise customer has a private GitHub App installation, their reviews are subsidized at pro rate. The `as any` cast also means TypeScript validation is bypassed.
**Fix:** Pass installation-specific configuration (userId / plan) into the bridge via `GitHubPRReviewerConfig`. Use a separate "github-app" account that has credits or a special billing path.

---

### [P2] — GitHub PR Review Queue Is Not Durable

**File:** `apps/api/src/integrations/github-pr-review/webhook-router.ts:35-73`
**Category:** Architecture
**Finding:** The `InProcessQueue` is a plain array in memory. Server restart loses all pending jobs. GitHub retries a webhook up to 3 times over ~3 hours, but if the server restarts during that window the retry may succeed, but in-flight jobs from the current process are lost.
**Impact:** PR reviews silently dropped on server restart or crash.
**Fix:** Replace `InProcessQueue` with a BullMQ queue (Redis-backed). The README explicitly identifies this as a known gap. The interface contract (`enqueue(job)` + `drain(handler)`) is clean enough for a drop-in replacement.

---

### [P2] — Card Data (PAN, CVV) Passes Through API Server

**File:** `apps/api/src/services/PesaPalService.ts:146-154`, `apps/api/src/routes/plan.ts:124`
**Category:** Security
**Finding:** The `card` object (`number`, `cvv`, `expiry_month`, `expiry_year`, `name`) is accepted from the HTTP request body and forwarded to PesaPal. The API server handles raw card data.
**Impact:** PCI DSS scope expansion. The server logs, error dumps, or any middleware that logs `req.body` could capture card data. This likely violates PCI DSS requirements unless the server is a PCI-scoped environment.
**Fix:** Remove card passthrough from the API. Have the frontend collect card data and post it directly to PesaPal's hosted form or iframe. PesaPal supports redirect and iframe modes that keep card data off the merchant server.

---

### [P2] — Agenda Has No Retry Configuration

**File:** `apps/worker/src/worker.ts:27`
**Category:** Architecture
**Finding:** The `ai-validation` job definition does not call `job.attempts(n)` or `job.backoff()`. Transient AI API errors (429 rate limit, 503 service unavailable) permanently fail the job with no retry.
**Impact:** Users lose their validation request on transient AI API errors. They must resubmit.
**Fix:** Add `job.attempts(3).backoff({ type: 'exponential', delay: 5000 })` in the job definition. Handle permanent errors (4xx except 429) vs transient errors (5xx, network) differently.

---

### [P2] — `getQueueStats()` Scans All Jobs Without Index

**File:** `apps/api/src/services/QueueService.ts:139-150`
**Category:** Architecture
**Finding:** `this.agenda.jobs({})` fetches all documents from `agendaJobs` collection with an empty filter — a full collection scan.
**Impact:** At scale (thousands of jobs), this becomes a slow query that can block the MongoDB connection pool.
**Fix:** Limit stats queries with date filters (e.g., jobs from the last 24h). Ensure `agendaJobs` has indexes on `nextRunAt`, `lastFinishedAt`, `failedAt`. Add `cleanup()` scheduling to regularly remove old completed jobs.

---

*End of Phase 7 — External Integrations & Cloned Repos*
