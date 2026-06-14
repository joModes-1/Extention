# Phase 5 — Business Logic & Domain Services

**Project:** AI Validator  
**Scan Date:** 2026-06-12  
**Scope:** All service files, orchestrator, reasoner, parser, validators, worker, validator-sdk, shared packages

---

## Table of Contents

1. [Credit System](#1-credit-system)
2. [Billing Service](#2-billing-service)
3. [Analytics Service](#3-analytics-service)
4. [Abuse Protection Service](#4-abuse-protection-service)
5. [Chunk Manager](#5-chunk-manager)
6. [Disk Cache](#6-disk-cache)
7. [Email Service](#7-email-service)
8. [File Discovery Service](#8-file-discovery-service)
9. [PesaPal Payment Service](#9-pesapal-payment-service)
10. [Queue Service](#10-queue-service)
11. [Streaming Service](#11-streaming-service)
12. [Token Optimizer](#12-token-optimizer)
13. [User Concurrency Service](#13-user-concurrency-service)
14. [Validation Cache](#14-validation-cache)
15. [Validation Stream Manager](#15-validation-stream-manager)
16. [Workspace Graph Manager](#16-workspace-graph-manager)
17. [Change Analyzer](#17-change-analyzer)
18. [File Watcher Service](#18-file-watcher-service)
19. [Validation Orchestrator](#19-validation-orchestrator)
20. [Merger (Result Merging & Ensemble)](#20-merger-result-merging--ensemble)
21. [Runner (Validator Execution)](#21-runner-validator-execution)
22. [Reasoner Layer](#22-reasoner-layer)
23. [Parser (tree-sitter)](#23-parser-tree-sitter)
24. [Validator Registry & Manager](#24-validator-registry--manager)
25. [Worker Process](#25-worker-process)
26. [Validator Plugins (packages/validators)](#26-validator-plugins-packagesvalidators)
27. [Validator SDK (packages/validator-sdk)](#27-validator-sdk-packagesvalidator-sdk)
28. [Shared Package (packages/shared)](#28-shared-package-packagesshared)
29. [System-Wide Data Flows](#29-system-wide-data-flows)
30. [Flags Summary](#30-flags-summary)

---

## 1. Credit System

**File:** `apps/api/src/services/CreditService.ts`

### Constants
- `TOKENS_PER_CREDIT = 2000` — hardcoded. Every 2000 tokens consumed equals 1 display credit.

### Credit Storage Model
Credits are stored **raw as tokens** in MongoDB collection `credits` (via the `Credit` mongoose model). The display layer divides by 2000 and floors. A user who spends 2700 tokens shows as −3 credits, carrying 1300 tokens forward invisibly. This is intentional per the code comment ("bank").

### Method: `tokensToCredits(tokens)`
- Pure math: `Math.floor(tokens / 2000)`.
- No DB access.

### Method: `getUserPlan(userId)` [private]
- DB read: `User.findById(userId).select('plan').lean()`
- Returns plan enum or `UserPlan.FREE` on error (swallows exceptions).

### Method: `initialCreditsFor(plan)` [private]
- Reads from `getPlanLimits(plan).initialCredits` (config/plans.ts, not read here).
- Returns `Number.MAX_SAFE_INTEGER` if `initialCredits === -1` (Enterprise = unlimited).

### Method: `initializeUser(userId, plan)`
- Idempotent upsert using `$setOnInsert` — safe on concurrent retries.
- DB write: `credits` collection, fields: `userId`, `creditBalance`, `planType`, `totalUsed=0`, `validationsThisMonth=0`, `monthAnchor=now`.
- Throws on DB error (rethrows).

### Method: `setPlan(userId, plan)`
- DB read: `credits` for current balance.
- DB write: sets `planType`, `creditBalance = max(current, newAllotment)`, resets `validationsThisMonth=0`, `totalUsed=0`, `monthAnchor=now`.
- **FLAG [P0 — Financial]:** `totalUsed` is reset to 0 when upgrading plans. Billing history is destroyed. No audit trail.
- No error handling — throws raw Mongoose errors.

### Method: `checkAndConsumeQuota(userId, plan)`
- Enterprise plan (`validationsPerMonth === -1`) skips all DB work and returns allowed.
- Month boundary logic: compares `monthAnchor` year+month to current date. On boundary crossing: resets counter to 1 and updates anchor.
- **Non-atomic month reset then consume:** reads credit, checks month, resets, increments — three separate operations. A concurrent call could see the reset record and both consume, potentially allowing double-spending across the month boundary.
- The increment is atomic: `findOneAndUpdate({ userId, validationsThisMonth: { $lt: limit } }, { $inc: { validationsThisMonth: 1 } })` with optimistic concurrency (checks `$lt` in the query condition).
- Returns `QuotaCheckResult` with `allowed`, `count`, `limit`, optional `reason`.

### Method: `refundQuotaSlot(userId)`
- DB write: `Credit.findOneAndUpdate({ userId, validationsThisMonth: { $gt: 0 } }, { $inc: { validationsThisMonth: -1 } })`.
- No error handling — silently drops on failure.

### Method: `reserveAndDeduct(userId, inputTokens, outputTokens)` — PRIMARY CREDIT DEDUCTION
- Cost = `inputTokens + outputTokens` (raw token sum, not divided by 2000).
- Atomic check-and-deduct: `findOneAndUpdate({ userId, creditBalance: { $gte: cost } }, { $inc: { creditBalance: -cost, totalUsed: cost } })`.
- If user does not exist: creates new credit record, then tries to atomically create+deduct in one `Credit.create()`. On duplicate key (race), falls back to atomic deduct.
- Returns `{ success, newBalance, deducted, reason? }`.
- **FLAG [P0 — Financial]:** `cost = inputTokens + outputTokens` stores raw tokens, not credits. The field `creditBalance` holds tokens. The display layer divides by 2000. This is consistent but undocumented and non-obvious — any future code that treats `creditBalance` as credits will double-bill users.

### Method: `deductCredits(userId, inputTokens, outputTokens)` — LEGACY
- Same atomic pattern as `reserveAndDeduct` but without user-initialization logic.
- Returns `{ success, newBalance, deducted }`.
- No error handling beyond returning `success: false`.

### Method: `deductActual(userId, tokensUsed)`
- Used after AI call returns actual token count.
- DB write: `Credit.findOneAndUpdate({ userId }, { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } })`.
- No guard on `creditBalance >= tokensUsed` — can drive balance negative.
- **FLAG [P0 — Financial]:** `deductActual` can take balance below zero with no floor. A user can run out of credits mid-validation and end up with a negative balance with no recovery path.

### Method: `hasCredits(userId)`
- Read-only: returns `{ allowed: balance > 0, balance }`.

### Method: `getCreditInfo(userId)`
- Read: `Credit.findOne({ userId })`.

### Method: `addCredits(userId, amount)`
- DB write: `$inc: { creditBalance: amount }` with upsert.
- No validation that `amount > 0` — admin could accidentally subtract.

### Method: `upgradeToPro(userId)`
- Thin wrapper around `setPlan(userId, UserPlan.PRO)`.
- **FLAG [P2 — Dead Code]:** This method is legacy and superseded by `setPlan`. Kept for compatibility.

### Method: `calculateCost(inputTokens, outputTokens)`
- Pure math: `inputTokens + outputTokens`. No division or credit conversion.
- **FLAG [P2 — Naming]:** Method is named `calculateCost` but returns tokens, not a monetary cost. Misleading name.

---

## 2. Billing Service

**File:** `apps/api/src/services/billingService.ts`

### Architecture Note
**This is a stub service.** All state is held in in-process `Map<string, Subscription>` and `Map<string, Usage>`. Data is lost on every server restart. No persistence layer. Not connected to PesaPalService or CreditService.

### Hardcoded Plans (in-memory array)
| Plan | Price | Validations/month | AI calls/month | Users/team |
|---|---|---|---|---|
| free | $0 | 1000 | 10 | 1 |
| pro | $29 | 10,000 | 1,000 | 5 |
| enterprise | $199 | unlimited | unlimited | unlimited |

**FLAG [P0 — DataIntegrity]:** These limits conflict with `apps/api/src/config/plans.ts` (not read in this phase). Two separate sources of truth for plan limits. `CreditService` reads `config/plans.ts`; `BillingService` has its own in-memory values.

**FLAG [P1 — Architecture]:** `BillingService` stores subscriptions in a `Map` (process memory). Restarts lose all subscription state. This is not a production billing system.

### Method: `getPlans()`
Returns the in-memory plan array.

### Method: `getUserSubscription(userId)`
- Returns from in-memory map; creates a default free subscription if not found.
- No DB read.

### Method: `subscribeToPlan(userId, planId, billingCycle)`
- Writes to in-memory map only.
- No DB write, no payment processing.

### Method: `cancelSubscription(userId)`
- Sets `status = 'cancelled'`, `endDate = now` in-memory.

### Method: `trackUsage(userId, type)`
- Accumulates `validations` and `aiCalls` in in-memory map keyed by `{userId}_{YYYY-MM}`.
- `aiCalls` cost: `+= 0.01` per call (hardcoded).
- **FLAG [P0 — Financial]:** AI cost tracked as floating-point addition (`0.01` per call). Accumulating floats produces drift. Should use integer cents.

### Method: `checkLimits(userId, type)`
- Reads in-memory subscription and usage. Returns `true` if within limits.
- No DB check.

### Method: `processPayment(userId, amount, paymentMethod)`
- **Stub only.** Logs and returns `true`. No actual payment processing.

### Method: `generateInvoice(userId, month)`
- Reads in-memory usage and subscription.
- Invoice total: `plan.price + usage.costEstimate` — floating-point addition.

---

## 3. Analytics Service

**File:** `apps/api/src/services/analyticsService.ts`

### Architecture Note
**In-memory only.** All data in `Map<string, ValidationAnalytics[]>`. No persistence. Lost on restart.

### Method: `recordValidation(analytics)`
- Pushes a `ValidationAnalytics` record to in-memory map keyed by `{userId}_{projectId}`.
- No DB write. No error thrown on failure.

### Method: `getUserAnalytics(userId, startDate?, endDate?)`
- Iterates all keys starting with `userId_`, filters by date.
- Calculates: totalValidations, totalIssues, averageExecutionTime, cacheHitRate, acceptanceRate.
- Calls `getTopRecurringIssues` and `getProjectBreakdown` (both in-memory).
- **FLAG [P1 — DataIntegrity]:** Fix-rate calculation inside `getTopRecurringIssues` is mathematically incorrect — it divides by `occurrences` after `occurrences` already includes the new count, producing wrong running averages.

### Method: `getProjectAnalytics(projectId, startDate?, endDate?)`
- Iterates all keys ending with `_${projectId}`.

### Method: `getTrendData(period, userId?, projectId?)`
- **Stub only.** Returns empty `data: []` array. Never implemented.

### Method: `exportAnalytics(format)`
- JSON: serializes all in-memory data.
- CSV: returns `'CSV export not yet implemented'`.
- **FLAG [P2 — Dead Code]:** CSV export is a defined interface that returns a hard-coded string, not an error.

---

## 4. Abuse Protection Service

**File:** `apps/api/src/services/AbuseProtectionService.ts`

### Constants (hardcoded)
- `MAX_DEVICES_PER_USER = 5`
- `BLOCK_MULTIPLE_FREE_ACCOUNTS = true`

### Method: `generateFingerprint(data)`
- Hash input: `{userId}:{ipAddress}:{userAgent}:{extensionId}` → SHA-256 → first 32 hex chars.
- Includes `userId` to prevent cross-user contamination (fix applied).

### Method: `checkAbuse(data)`
- DB read 1: `DeviceFingerprint.findOne({ deviceId, isBlocked: true })`.
- DB read 2 (if `BLOCK_MULTIPLE_FREE_ACCOUNTS`): `DeviceFingerprint.distinct('userId', { ipAddress, createdAt: { $gte: 24h ago } })`.
  - If >3 distinct userIds from same IP in 24h AND current userId not in that list → blocks.
  - **FLAG [P1 — Logic]:** The condition `!ipAccounts.includes(data.userId)` means a 4th new account from the same IP is blocked, but the first 4 accounts (who were already registered before the check) can always pass. This check fires on "new arrivals to an IP" only, not on all accounts sharing an IP.
- DB read 3: `DeviceFingerprint.countDocuments({ userId })` — checks MAX_DEVICES_PER_USER.
- On any DB error: fails open (returns `allowed: true`).

### Method: `registerDevice(data)`
- DB write: upsert into `DeviceFingerprint` with `lastSeen: now`.
- Throws on DB error.

### Method: `checkAndRegisterDevice(data)` — PREFERRED ATOMIC VERSION
- Checks if device exists → if yes, updates `lastSeen`.
- If new device: counts existing devices, checks limit, then creates.
- **FLAG [P1 — Race Condition]:** TOCTOU between `countDocuments` and `create`. Two concurrent requests for new devices on the same user could both count 4 (under limit) and both insert, reaching 6 devices. The method comment claims this is fixed but does not use a DB-level constraint or atomic operation.

### Method: `blockDevice(deviceId, reason)`
- DB write: `DeviceFingerprint.updateMany({ deviceId }, { isBlocked: true, blockReason: reason })`.
- Updates ALL records with the same deviceId across all users.

### Method: `getUserDevices(userId)`
- DB read: `DeviceFingerprint.find({ userId }).sort({ lastSeen: -1 })`.
- Returns `[]` on error.

### Method: `removeDevice(userId, deviceId)`
- DB write: `DeviceFingerprint.deleteOne({ userId, deviceId })`.
- Throws on error.

---

## 5. Chunk Manager

**File:** `apps/api/src/services/ChunkManager.ts`

In-process (no DB). Used for breaking large validation jobs into sub-chunks.

### Constructor
- `maxConcurrentChunks` (default 3), `functionsPerChunk` (default 15).

### Method: `createChunks(slices)`
- Groups slices by `context.enclosingFunction.name` (keeps related slices together).
- Splits into chunks where each chunk contains at most `functionsPerChunk` functions.
- Assigns sequential `chunkId = chunk_{index}_{Date.now()}`.
- **FLAG [P2 — Correctness]:** `chunkId` uses `Date.now()` which is not guaranteed unique under rapid concurrent calls. Two chunks created in the same millisecond get identical IDs.

### Method: `getNextPendingChunk()`
- Marks chunk `status = 'processing'`, records `startedAt = Date.now()`.
- Enforces `maxConcurrentChunks` limit.

### Method: `completeChunk(chunkId, result, modelUsed)`
- Marks `status = 'completed'`, records `completedAt`, `modelUsed`, clears from `activeChunks`.
- Fires `notifyProgress()`.

### Method: `failChunk(chunkId, error)`
- Marks `status = 'failed'`, records `completedAt`, clears from `activeChunks`.

### Method: `retryChunk(chunkId)`
- Resets a failed chunk to `status = 'pending'`, clears all result fields.

### Method: `getAggregatedResults()`
- Flattens issues from all completed chunks, tags each with `_chunkId`, `_modelUsed`, `_chunkIndex`.

### Method: `getProgress()`
- Computes `percentComplete = Math.round(completed/total * 100)`.
- ETA: `(avgTimePerChunk * remainingChunks)` — only computed when `processing > 0 && completed > 0`.

---

## 6. Disk Cache

**File:** `apps/api/src/services/DiskCache.ts`

File-system based cache. Shared between API and Worker processes.

### Cache Location
- Default: `<repo-root>/.cache/validations/` — resolved via `__dirname`, not `process.cwd()`.
- Override: `DISK_CACHE_DIR` env var.
- Sharded: first 2 chars of the sanitized key become the subdirectory.

### Cache Entry Format
```
{ v: 1, cachedAt: number, ttlMs: number, data: any }
```

### Method: `init()`
- Creates cache directory with `fs.mkdir(CACHE_DIR, { recursive: true })`.

### Method: `get(key)`
- Reads file from `{CACHE_DIR}/{shard}/{safeKey}.json`.
- Validates cache version `entry.v === 1`.
- TTL check: `Date.now() > cachedAt + ttlMs` → deletes file and returns null.
- Returns `null` on any error (file not found, parse error, etc).

### Method: `set(key, data, ttlSeconds)`
- Sanitizes key: replaces `:` with `_` for Windows compatibility (NTFS alternate data streams).
- Creates shard directory if needed.
- Writes JSON file atomically (no atomic rename — writes directly).
- **FLAG [P1 — DataIntegrity]:** `writeFile` is not atomic. A crash during write leaves a partial/corrupt JSON file. Next `get` will silently return null (parse error swallowed), but the corrupt file remains on disk until eviction.

### Method: `delete(key)`
- `fs.unlink(filePath).catch(() => {})` — silently ignores errors.

### Method: `clear()`
- `fs.rm(CACHE_DIR, { recursive: true, force: true })` then recreates directory.

---

## 7. Email Service

**File:** `apps/api/src/services/EmailService.ts`

SMTP-based email using Nodemailer. Transporter created at module load time.

### Configuration (env vars)
- `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.

### Method: `sendIssueReport(opts)`
- Sends bug/feature report to `SMTP_USER` (admin address).
- From: `AI Validator <SMTP_FROM>`, Reply-To: user's email.
- Subject: `[{Type}] {Title}`.
- Throws on SMTP failure (no try/catch).
- **FLAG [P1 — Security]:** `opts.description` is included in HTML body with only `<` escaped. `>`, `"`, `'`, `&` are NOT escaped. XSS risk in email clients that render HTML and allow script injection.

### Method: `sendVerificationCode(email, code)`
- Sends 6-digit verification code with 15-minute expiry notice.
- **FLAG [P1 — Security]:** `code` is rendered directly in HTML without escaping. If `code` somehow contains HTML characters (theoretically shouldn't, but no validation), XSS is possible in email clients.
- Throws on SMTP failure (no try/catch).

---

## 8. File Discovery Service

**File:** `apps/api/src/services/FileDiscoveryService.ts`

### Method: `discover(workspaceRoot, options)`
- Validates `workspaceRoot` is a directory.
- Recursively scans, applying `DEFAULT_EXCLUDE_PATTERNS` (extensive list of ~150 patterns).
- Max file size: 1 MB (default). Files exceeding this go to `largeFiles` array, not validated.
- Max files: 10,000 (default).
- Detects language from extension (20 languages).
- Identifies entry points via patterns: `index.*`, `main.*`, `app.*`, `server.*`, `cli.*`.

### Cost Estimation Logic
- Input tokens: `totalLines * 4.5` tokens per line.
- Output tokens: `files.length * 500` tokens per file.
- Costs priced at hardcoded model rates:
  - `claude-3-opus`: $0.015/$0.075 per 1K tokens
  - `claude-3-sonnet`: $0.003/$0.015
  - `claude-3-haiku`: $0.00025/$0.00125
  - etc.
- **FLAG [P2 — Staleness]:** Model pricing table is hardcoded. Claude 3 prices are outdated (Claude 3.5, 3.7 not listed). `gpt-4-turbo` pricing is also outdated.

### File Priority Sort
Entry points first → newer by mtime → smaller by size.

### Exclusion Pattern Matching
`shouldExclude` converts glob `*` to `.*` regex. Checks file name, relative path, and path segments.
- **FLAG [P2 — Logic]:** JSON files are in the exclusion list (`*.json`). This means `package.json`, `tsconfig.json` would be excluded from validation, but also any JSON config files the user may want validated.

---

## 9. PesaPal Payment Service

**File:** `apps/api/src/services/PesaPalService.ts`

### Architecture
Raw `https`/`http` requests using Node.js built-ins (no axios/fetch). Forces IPv4 DNS via `dns.setDefaultResultOrder('ipv4first')`.

### Environments
- Sandbox: `https://cybqa.pesapal.com/pesapalv3`
- Production: `https://pay.pesapal.com/v3`
- Controlled by `PESAPAL_ENV === 'production'`.

### Token Caching
Module-level `tokenCache: { token, expiresAt }`. Cache duration: 4 minutes (PesaPal tokens expire in 5 minutes).

### IPN Caching
Module-level `ipnCache: { ipnId }`. Cached for process lifetime. IPN endpoint registered via `PESAPAL_IPN_URL` env var.

### Full Payment Flow

**Step 1: `getToken()`**
- POST `/api/Auth/RequestToken` with `{ consumer_key, consumer_secret }`.
- Credentials from `PESAPAL_CONSUMER_KEY`, `PESAPAL_CONSUMER_SECRET`.
- Throws if credentials not configured or if response has no `token`.

**Step 2: `getIpnId(token)`**
- POST `/api/URLSetup/RegisterIPN` with `{ url: PESAPAL_IPN_URL, ipn_notification_type: 'GET' }`.
- Notification type is always GET (PesaPal will GET the IPN URL on payment events).
- Throws if response has no `ipn_id`.

**Step 3: `submitOrder(opts)`**
- POST `/api/Transactions/SubmitOrderRequest`.
- Builds order body with: `id` (reference), `currency`, `amount`, `description`, `callback_url`, `notification_id`, `billing_address`, optional `card`.
- Returns `{ orderTrackingId, redirectUrl }`.
- Throws if response has no `order_tracking_id`.

**Step 4: `getTransactionStatus(token, orderTrackingId)`**
- GET `/api/Transactions/GetTransactionStatus?orderTrackingId={id}`.
- Returns `payment_status_description` string or `'INVALID'`.
- **FLAG [P0 — Financial]:** No state machine validation. The caller can call `getTransactionStatus` at any time and the service will report any status string PesaPal returns. There is no validation that transitions are `PENDING → COMPLETED` vs `PENDING → FAILED`. No guard against processing a payment twice.

**High-level: `checkout(opts)`**
- Combines `getToken()` + `getIpnId()` + `submitOrder()` in one call.
- Returns only `{ orderTrackingId }` (not the redirect URL — this is a bug if callers need to redirect the user).
- **FLAG [P1 — DataIntegrity]:** `checkout()` discards `result.redirectUrl`. Callers cannot redirect users to the PesaPal payment page using only the `orderTrackingId`.

### Webhook (IPN) Flow
There is NO webhook handler or IPN processing implemented in `PesaPalService.ts`. The IPN registration merely tells PesaPal where to call. The actual IPN handling (confirming payment, updating credits/subscription) must be in a router file (not analyzed in this phase).

**FLAG [P0 — Financial]:** No IPN verification. PesaPal sends a GET to `PESAPAL_IPN_URL`. There is no signature verification that the IPN request came from PesaPal. Any actor who knows the IPN URL can fake a payment confirmation.

---

## 10. Queue Service

**File:** `apps/api/src/services/QueueService.ts`

Uses **Agenda** (MongoDB-backed job queue), same `agendaJobs` collection as the Worker.

### Job Type: `ai-validation`
Only one job type. Job data shape (`AIJobData`):
- `userId`, `userPlan`, `requestId`, `content`, `fileName`, `fileType`, `language`, `model`, `isByok`, `estimatedTokens`, `options/preferences`, `result` (populated by worker).

### Method: `addJob(data)`
- Strips `apiKey` from job data before persisting (`computeJobData`).
- Sets `isByok = safeData.isByok ?? !!apiKey`.
- Sets job unique by `data.requestId` (prevents duplicates).
- Calls `job.schedule(new Date())` to set `nextRunAt = now` (required for Agenda to pick it up).
- Saves to `agendaJobs` MongoDB collection.
- **FLAG [P2 — Correctness]:** `.unique()` call is wrapped in a try/catch silently swallowing errors from older Agenda versions. If unique constraint fails silently, duplicate jobs can be enqueued.

### Method: `canEnqueue(userId, isByok, userPlan)`
- Delegates to `userConcurrencyService.canEnqueue()`.

### Method: `getJobStatus(jobId)`
- Queries `agendaJobs` collection by `data.requestId`.
- Status derivation: `failedAt` → 'failed', `lastFinishedAt` → 'completed', `lockedAt` → 'active', else → 'waiting'.

### Method: `getJobResult(jobId)`
- Returns `j.attrs.data?.result ?? null` — the result stored by the worker on `job.attrs.data.result`.

### Method: `cleanup()`
- Cancels all jobs with `lastFinishedAt` older than 24 hours.

### QueueService Instance
Singleton exported as `queueService`. The `QueueService` constructor connects Agenda to MongoDB but does NOT call `agenda.start()` — this is a pure enqueue/query client.

---

## 11. Streaming Service

**File:** `apps/api/src/services/StreamingService.ts`

Thin utility wrapper around Express `Response` for Server-Sent Events (SSE).

### Method: `setupStream(res)`
- Sets headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`.

### Method: `sendChunk(res, chunk)`
- Writes `data: {JSON}\n\n` to response.
- Returns `false` on write error (client disconnect).

### Method: `sendToken(res, token)` / `sendThinkingStatus(res)` / `sendError(res, error)` / `sendComplete(res, result, metadata)`
- Wrappers around `sendChunk`.
- `sendError` and `sendComplete` call `res.end()`.

### Method: `streamAIResponse(res, response, metadata, chunkDelay=50ms)`
- Simulates streaming by splitting the already-complete `response` string into 10-character chunks.
- Uses `AbortController` + `res.on('close')` for client-disconnect handling.
- `chunkDelay` defaults to 50ms between characters — this is simulated streaming, not real token streaming from an AI provider.
- **FLAG [P2 — Architecture]:** This is a fake streaming implementation. Real AI streaming (e.g., Anthropic streaming API) is not used. The full response is computed first, then drip-fed character by character. This provides no latency benefit.

---

## 12. Token Optimizer

**File:** `apps/api/src/services/TokenOptimizer.ts`

### Constants (hardcoded)
- `DEFAULT_MAX_INPUT = 4000` tokens
- `DEFAULT_MAX_OUTPUT = 800` tokens
- `CHARS_PER_TOKEN = 4` (approximation for truncation)
- Hard upper bound: `MAX_INPUT_TOKENS_LIMIT = 16000`, `MAX_OUTPUT_TOKENS_LIMIT = 4000`

### Method: `estimateTokens(text)`
- Splits on whitespace, camelCase boundaries, punctuation.
- Adds extra for long words (>4 chars: `ceil(len/4) - 1` extra tokens).
- Emoji counted as 2 extra tokens each.
- Returns integer count.
- **FLAG [P2 — Accuracy]:** Token estimation algorithm is a heuristic and can diverge significantly from actual tokenizer output for code (which has long identifiers, special characters). Underestimating tokens can cause unexpected API cost overruns; overestimating can truncate content unnecessarily.

### Method: `optimizeInput(code, options)`
- Removes comments only if `options.removeComments === true` (default false).
- Collapses whitespace only if `options.removeWhitespace === true`.
- If still over budget: binary-search truncation to exact token count, appends `[Content truncated due to token limit]`.
- Emergency fallback: if binary search result still exceeds limit, applies 90% ratio truncation.
- Returns `{ optimized, originalTokens, optimizedTokens, savings }`.

### Method: `createValidationPrompt(code, language, options)`
- Calls `optimizeInput`, builds prompt with 4 categories: security, performance, code quality, best practices.
- Estimates output as `min(optimizedTokens / 4, maxOutput)`.
- Output prompt format: `JSON array of {severity, line, message, fix}`.

### Method: `truncateResponse(response, maxTokens=800)`
- Truncates at `maxTokens * 4` chars.
- Attempts to find last valid JSON array/object end bracket.
- **FLAG [P2 — Logic]:** `CHARS_PER_TOKEN = 4` is used for truncation but `estimateTokens` uses a different algorithm. The same text can estimate differently depending on which method is called, leading to inconsistent budget enforcement.

---

## 13. User Concurrency Service

**File:** `apps/api/src/services/UserConcurrencyService.ts`

Manages per-user job concurrency using MongoDB lease records.

### Limits (hardcoded)
| Plan | In-flight | Queue depth |
|---|---|---|
| free | 1 | 3 |
| pro | 3 | 10 |
| team | 5 | 25 |
| enterprise | 10 | 100 |
| BYOK (any plan) | 1 | 5 |

- `LEASE_TTL_MS = 12 * 60 * 1000` (12 minutes, longer than Agenda's 10-minute `lockLifetime`).

### MongoDB Collection: `user_concurrency_leases`
Fields: `userId`, `leaseId` (UUID), `isByok`, `expiresAt`, `createdAt`.
Indexes: TTL on `expiresAt`, `userId`, unique on `(userId, leaseId)`.

### Method: `acquireSlot(userId, isByok, userPlan)`
1. Inserts a lease record unconditionally.
2. Counts active leases (`expiresAt > now`).
3. If count exceeds limit, deletes the just-inserted lease and returns `{ acquired: false }`.
- This is an **optimistic insert + rollback** pattern to close TOCTOU gap.
- **FLAG [P1 — Race Condition]:** The optimistic insert approach still has a window: between `insertOne` and `countDocuments`, another worker could have also inserted and counted, both seeing count-at-limit+1. Both then delete their own record. Net result: nobody gets a slot even if one was available. Under high load this causes starvation.

### Method: `releaseSlot(userId, leaseId)`
- `deleteOne({ userId, leaseId })`. Errors swallowed (best-effort).

### Method: `renewLease(userId, leaseId)`
- Updates `expiresAt` to `now + 12 minutes`. For long-running jobs. Called every 5 minutes from the worker.

### Method: `canEnqueue(userId, isByok, userPlan)`
- Counts waiting Agenda jobs: `agendaJobs` collection where `data.userId = userId`, `lockedAt = null`, `lastFinishedAt = null`, `failedAt = null`.
- Returns `queued < limit`.

---

## 14. Validation Cache

**File:** `apps/api/src/services/ValidationCache.ts`

**In-process memory cache.** Not Redis. All data lost on restart.

### Constants
- `DEFAULT_TTL = 3600 * 1000` (1 hour)
- `MAX_CACHE_SIZE = 1000` entries
- `CACHE_VERSION = 'v1'`

### Method: `generateKey(content, model, preferences, userPlan)`
- SHA-256 of `{version}:{plan}:{model}:{prefsJSON}:{content}`.
- Returns `validation:{first 32 hex chars}`.
- Includes `userPlan` in key to prevent plan cross-contamination.

### Method: `get(key)`
- Checks TTL: `Date.now() < entry.expiry`.
- Triggers cleanup if >60 seconds since last cleanup.
- Returns `null` on miss.

### Method: `set(key, value, ttl?)`
- Evicts oldest entry (by insertion order, not LRU) when at `MAX_CACHE_SIZE`.
- **FLAG [P1 — DataIntegrity]:** Eviction policy is insertion-order (first key in iteration). This is NOT LRU. A recently-used entry that was inserted first will be evicted before an old, never-accessed entry inserted later. Cache effectiveness degrades under sustained load.
- **FLAG [P1 — Architecture]:** In-process memory cache with no Redis. In a multi-instance deployment (multiple API pods), each pod has an independent cache. Two identical validations from different pods will both hit the AI, doubling costs.

### Method: `clear()` / `delete(key)` / `getStats()`
- Standard operations.

---

## 15. Validation Stream Manager

**File:** `apps/api/src/services/ValidationStreamManager.ts`

Manages multi-file workspace validation streams. Singleton.

### Session Lifecycle
1. `createSession(userId, workspaceRoot, files, userPlan, options, isByok)` → creates `StreamSession` with unique `sessionId = stream_{Date.now()}_{UUID}`.
2. `startStream(sessionId, onEvent, options)` → processes files in batches, fires SSE events.
3. `cancelStream(sessionId)` → aborts `AbortController`.
4. `cleanupSession(sessionId)` → removes session from memory, clears results.

### Session Limits
- `MAX_SESSIONS = 100` concurrent sessions (across all users).
- Session TTL: 1 hour since last activity.
- Background cleanup: every 5 minutes.

### Credit Deduction
Per file, after each successful validation: `CreditService.deductActual(userId, tokensUsed)`. Called asynchronously (`.catch()` logs only). BYOK users skipped.
- **FLAG [P1 — Financial]:** Credit deduction is fire-and-forget (`CreditService.deductActual(...).catch(...)`). If MongoDB is unavailable, tokens are consumed (AI API was called) but credits are not deducted. Users get free validations during DB outages.

### Concurrency
`ConcurrencyLimiter` — per-user limit of 10 concurrent file validations.
- Queue depth: `MAX_QUEUE_DEPTH = 1000` pending requests per user.
- Queue timeout: 30 seconds.
- Queue cleared on session end.

### File Processing
- Files sorted by priority: entry points first → newer → smaller.
- Batch size: 5 files (default).
- `cacheValidations=false` sets `skipCache=true` in orchestrator.
- Reads file content from disk (`fs.readFile`) unless `file.content` already provided (remote validation).

### Events Fired
`connected` → `file-start` → (`file-complete` | `file-error`) × N → (`stream-complete` | `stream-error`).

---

## 16. Workspace Graph Manager

**File:** `apps/api/src/services/WorkspaceGraphManager.ts`

In-process TypeScript AST graph. Singleton per workspace root.

### Graph Structure
- `nodes: Map<string, GraphNode>` — file, function, class, variable, import, export, cfg_node, use nodes.
- `edges: Map<string, GraphEdge>` — contains, calls, imports, exports_to, defines, uses, cfg, dfg, depends_on.
- `fileIndex: Map<filePath, Set<nodeId>>`.
- `functionIndex: Map<functionName, nodeId>`.
- `importIndex: Map<filePath, Set<importedPath>>`.

### Method: `updateFile(filePath, content)`
1. Removes old nodes/edges for the file.
2. Parses file with TypeScript compiler API (`ts.createSourceFile`).
3. Extracts: function declarations, import declarations, variable statements.
4. Builds cross-file import edges (relative imports only).
5. Updates change history (last 10 entries only via `recentChanges: this.changeHistory.slice(-10)` in summary).
- **FLAG [P1 — Memory]:** `changeHistory` array grows unbounded — no cap on `changeHistory.push()`. Long-running processes will accumulate indefinitely.

### Method: `removeFile(filePath)`
- Collects edges and function index entries to delete before iterating (safe deletion pattern).

### Method: `getAffectedSubgraph(filePath)`
- Finds files that import the changed file (via `importIndex`).
- Finds functions in other files that call functions in the changed file.
- Returns `{ nodes, edges, impactedFiles }`.
- **FLAG [P2 — Logic]:** Import path matching uses `importedPath.includes(normalizedPath) || normalizedPath.includes(importedPath)` — substring matching, not exact path equality. Can produce false positives (e.g., `src/auth.ts` would match `src/auth-utils.ts`).

### Method: `buildFileGraph(filePath, content)`
- Only processes `FunctionDeclaration` nodes at top level (not class methods, arrow functions in class bodies, async IIFEs, etc.).
- **FLAG [P2 — Completeness]:** Function graph is incomplete. Arrow function class members, class methods, and object methods are not extracted as graph nodes.

### Global Singleton
```typescript
let globalWorkspaceGraphManager: WorkspaceGraphManager | null = null;
export function getWorkspaceGraphManager(workspaceRoot: string): WorkspaceGraphManager
```
- The singleton ignores the `workspaceRoot` parameter after first call. A second call with a different `workspaceRoot` silently returns the first instance.
- **FLAG [P1 — Logic]:** Multi-workspace scenarios (multiple users with different roots) share one graph. Graph data from user A's workspace contaminates user B's validation context.

---

## 17. Change Analyzer

**File:** `apps/api/src/services/changeAnalyzer.ts`

**Stub only.** `analyze(filePath, oldContent?)` reads the new file content but returns `isMeaningful: true`, `changeType: 'unknown'` unconditionally.

- **FLAG [P2 — Dead Code]:** This service is defined but the analysis logic is labeled a placeholder and never actually implemented. It always classifies every change as meaningful.

---

## 18. File Watcher Service

**File:** `apps/api/src/services/fileWatcher.ts`

Uses `chokidar` (lazy ESM import) to watch file system changes.

### Configuration defaults
- Ignored: `node_modules`, `.git`, `dist`, `build`, `*.log`, `.DS_Store`.
- `awaitWriteFinish: { stabilityThreshold: 500ms, pollInterval: 100ms }`.
- Depth: 10 directory levels.

### Method: `start(config?)`
- Loads chokidar dynamically (ESM only package).
- Waits for `ready` event before resolving.
- Tracks watched paths.

### Event Handling
On file change/add: updates WorkspaceGraphManager then adds to `changeQueue`.
On file delete: removes from WorkspaceGraphManager.
Queue is debounced 500ms, then deduped per file (last event wins per file).
Emits `fileChange` event for consumers.

### getWorkspaceGraphManager Call
`getWorkspaceGraphManager(process.cwd())` — uses CWD, not the configured watch path.
- **FLAG [P1 — Logic]:** Uses `process.cwd()` as the workspace root for graph manager, which is the API server's working directory, not the user's workspace. Graph edges will have incorrect absolute paths.

---

## 19. Validation Orchestrator

**File:** `apps/api/src/orchestrator/index.ts`

This is the central domain service. `orchestrateValidation()` is called from routes, the worker, and the stream manager.

### Rate Limits (in-memory, per plan/minute)
| Plan | RPM | Burst |
|---|---|---|
| free | 10 | 20 |
| pro | 60 | 120 |
| team | 120 | 240 |
| enterprise | 500 | 1000 |
| byok | 60 | 120 |

Rate limit state lives in `EnhancedOrchestrator.requestCounts` — in-memory, per-process. Multi-instance deployments do not share rate limit state.

### `orchestrateValidation(options)` — Main Entry Point

**Step 1: Redaction**
- `redactSensitiveData(content, { redactEmails: false, redactPhones: true })` — only phone numbers are redacted, NOT email addresses.
- **FLAG [P1 — Privacy]:** Email addresses are explicitly excluded from redaction (`redactEmails: false`). User code containing email addresses is sent to AI providers.

**Step 2: Cache Key Generation**
- `hashContent(content, language, '1.0.2', undefined, privacyMode)` — validator version hardcoded as `'1.0.2'`.
- Cache salt includes: `CACHE_VERSION='v1'`, `validatorType`, `preferences`, `model`, `baseUrl`, `privacyMode`, `userPlan`, `scope`.
- **FLAG [P2 — Staleness]:** Validator version `'1.0.2'` is hardcoded in the hash. Cache entries are not invalidated when actual validator logic changes unless this string is manually bumped.

**Step 3: BYOK vs Platform API Key Resolution**
- Only FREE plan users use BYOK (their stored `ModelProvider` keys).
- Non-free users AND when no BYOK key: falls back to `PLATFORM_API_KEY` / `PLATFORM_PROVIDER` / `PLATFORM_BASE_URL` env vars.
- Default model: `anthropic/claude-3.5-sonnet` via OpenRouter.
- DB read: `ModelProvider.find({ userId }).sort({ updatedAt: -1 })` — fetches all providers, picks by priority order: openrouter > openai > anthropic > google > azure > custom.

**Step 4: Cache Check**
- `DiskCache.get(saltedCacheKey)` — returns early on hit.
- Zero-issue results from AI calls cached for only 600s (10 min) as a quality guard.

**Step 5: Validator Selection**
- `validatorManager.getValidators()` — gets all registered validator instances.
- Filters by: `supportedLanguages` (wildcard `'*'` means all), `fileType` if specified.
- Architectural validators (DependencyCruiser) skipped by default (`skipArchitectural` defaults to `true`).
- **Currently only Claude validator loads** (see `validators/index.ts` allowlist).

**Step 6: VILLA AI Input Construction**
For files ≤ 1100 lines:
- `buildTruthPack`: resolves local imports, extracts exported names — max 4000 chars.
- `buildStructuralSummary`: regex-extracts class/function/const names with line numbers.
- Content sent as: `TRUTH_PACK + TARGET_MODE + STRUCTURE_SUMMARY + content`.

For files > 1100 lines: sliced into 1050-line chunks with 50-line overlap.
- Sequential processing, context carryover between slices (`PREVIOUS_FINDINGS`).

For selection/partial validation:
- Line range converted to character range.
- Sends only the selected chunk with `VILLA_TARGET_MODE: partial`.

**Step 7: Layered vs Standard Mode**
`layeredMode` (disabled in standard path): 3 layers — local validators, pattern validators (skipped), AI validators.
Standard mode: local validators in parallel, then AI validators in parallel.
Max concurrent remote validators: 3.

**Step 8: Result Merging**
`mergeResults(validatorResults)` — see Section 20.

**Step 9: Normalization and AI Reasoning**
`NormalizationService.normalizeAndBuildGraph()` + `AIReasoningService.reason()` — see Section 22. Errors swallowed, falls back to merged issues.

**Step 10: Priority Filtering**
`filterIssuesByPriority(sorted, maxIssues)` — default 100 issues max. Security issues prioritized first (Semgrep source).

**Step 11: Stats Calculation**
`creditsUsed = totalTokens / 2000` (floating point division).
- **FLAG [P0 — Financial]:** `calculateCreditsUsed` returns `tokens / 2000` as a float. This value is stored in `stats.creditsUsed`. If any downstream code treats this as an integer credit count for billing decisions, it will be wrong (e.g., 1999 tokens = 0.9995 credits, not 0).

**Step 12: DB Logging**
`logValidation()` — saves to `validations` collection with 10-second timeout. Also saves up to 100 individual `ValidationResult` records (configurable via `MAX_INDIVIDUAL_RESULTS`). Both use `Promise.race` with timeouts. Non-fatal on failure.

**Step 13: Cache Write**
`DiskCache.set(saltedCacheKey, result, ttl)` — TTL from config, reduced to 600s for empty AI results.

### `buildVillaAiInput(workspaceRoot, options, redactedContent)`
Privacy mode is hardcoded to `'third-party-allowed'` regardless of user preferences.
- **FLAG [P1 — Privacy]:** `effectivePrivacyMode: 'third-party-allowed'` is forced. User's `privacyMode: 'local-only'` preference in the request is silently ignored. All code is sent to third-party AI providers.

### `sliceFileByLines(content, fileName)`
Files > 1100 lines are sliced into chunks of 1050 lines with 50-line overlap.
- Iteration safety: `MAX_ITERATIONS = 10000` hard limit, `MIN_PROGRESS = max(1, max(10, floor(1050 * 0.1)))` = 105 lines minimum progress per iteration.

---

## 20. Merger (Result Merging & Ensemble)

**File:** `apps/api/src/orchestrator/merger.ts`

### Consensus Algorithm

1. Counts AI validators that actually made real calls (`tokensUsed > 0`, `status === 'succeeded'`, not skipped).
2. Consensus threshold: `max(2, ceil(totalAiValidators * 0.5))`. With 1 AI validator, threshold = 1 (no consensus needed). With 2+, threshold = 2.
3. Groups issues by `{fileKey}:{Math.floor(startLine/5)}:{semanticSignature}`.
   - "Same location" = within 5 lines.
   - Semantic signature: if `ruleId` exists and doesn't start with `ai-`, use `rule:{ruleId}`. Otherwise use type, or fall back to message heuristics.

4. For each group: picks best issue (highest confidence), boosts confidence if consensus met: `+0.2 * (consensusCount - 1)`, capped at 0.4 boost, max confidence 1.0.

5. All issues from all groups are kept (no rejection based on consensus count). Metadata includes `consensus: true/false`, `consensusCount`, `warning: 'Low consensus - verify manually'` on non-consensus issues.
- **FLAG [P2 — Logic]:** Despite labeling some issues as "low consensus", no issues are actually rejected by the merger. The flag is informational only. The comment `consensusRejected` is always 0 and never reported.

### Severity Normalization
- `'error'/'high'/'fatal'/'blocker'` → MAJOR
- `'warning'/'warn'/'medium'` → MINOR
- `'suggestion'/'low'` → INFO
- Numbers: ≥2 → MAJOR, 1 → MINOR, 0 → INFO

### Semantic Signature Heuristics
Regex-based keywords: `sql injection` → `ai:sqli`, `out-of-bounds` → `ai:oob`, `weak password` → `ai:weak-password`, etc.

---

## 21. Runner (Validator Execution)

**File:** `apps/api/src/orchestrator/runner.ts`

### `runValidators(validators, input, context, options)`
- Default: parallel execution, max 5 concurrent validators total, max 3 concurrent remote.
- Splits validators into local (no network) and remote (network), runs local first.
- Timeout: controlled by `VALIDATOR_TIMEOUT_MS` env var. Default is 0 (no timeout). Max enforced at `MAX_TIMEOUT_MS = 300,000ms` (5 minutes).
- Uses `AbortController` to signal timeout to validators.

### `runLayeredValidation(validators, input, context, options)`
Layer 1: All local validators (ESLint, TypeScript, etc).
Layer 2: Pattern validators — **not implemented**, skipped.
Layer 3: AI validators — only if `userPlan !== 'free'` AND `aiValidators.length > 0`.
- Layer 3 builds `programGraph` via `NormalizationService.buildProgramGraphFromContent()`.
- Builds issue-based slices (up to 5) and semantic function slices (up to 15).
- Sends workspace graph context to AI validators: affected files, cross-file deps.
- Max layer 3 concurrency: 3.
- Layer 3 timeout hardcoded at 30 seconds (ignores `VALIDATOR_TIMEOUT_MS`).

### `runBatch(validators, input, context, options)`
Worker pool with configurable concurrency. Each validator gets `AbortController.signal` in context. Failures produce an empty result with error in metadata (no re-throw).

---

## 22. Reasoner Layer

### `NormalizationService` (normalizationService.ts)

**Key method: `buildProgramGraphFromContent(content, fileName, language)`**
- Parses TypeScript/JavaScript with `ts.createSourceFile`.
- Extracts top-level functions only (function declarations and `const f = () => {}` arrow functions).
- Builds CFG (control flow graph) per function: if/else, switch, try/catch/finally, while/for/do loops, return/throw.
- Builds DFG (data flow graph) per function: variable definitions and uses.
- Extracts call edges, await edges, event `.on`/`.emit` edges, state read/write edges.
- Node limit: 500 total, 100 per function CFG, 50 per function DFG.
- Edge limit: 1000 total, 200 per function CFG.
- Stores first 50K chars of source text for semantic slice extraction.

**Key method: `buildSemanticSlices(pg, maxSlices=10)`**
- Selects up to 10 functions, sorted: exported first, then by line.
- Skips trivial functions (<3 lines, not async, not exported).
- Skips low-complexity functions (low complexity, not exported, no calls, not async).
- Returns per-function: name, signature, lines, complexity, semantic summary (calls, mutations, hasAsync, hasErrorHandling, hasLoops, hasConditionals), code snippet (first 1200 chars of body).

**Key method: `normalizeAndBuildGraph(validatorResults)`**
- Flattens all issues from all validators.
- Maps issues to `{ id, engine, message, severity, range, symbol: 'placeholder_symbol' }`.
- **FLAG [P2 — Dead Code]:** `symbol` is always `'placeholder_symbol'`. The graph returned is a static placeholder `{}` with hardcoded `hasDirectDbAccessFromApi: undefined` (falsy). The AI Reasoner rules that depend on `graph.symbols` and `graph.hasDirectDbAccessFromApi` never trigger.

### `AIReasoningService` (aiReasoningService.ts)

**`reason(normalizedIssues, graph)`**
- **Simulated reasoning only.** No actual AI model call.
- Applies three hardcoded rules:
  1. Suppress ESLint `no-unused-vars` if TypeScript graph says symbol is used as type (never fires — `graph.symbols` is empty placeholder).
  2. Promote dependency-cruiser issues to `fix` priority (fires only when DependencyCruiser runs, which is currently disabled).
  3. Default: `action: 'fix'` for all other issues.
  4. If `graph.hasDirectDbAccessFromApi`: add architectural warning (never fires — graph placeholder has no such property).
- **FLAG [P2 — Dead Code]:** This entire reasoning layer produces no meaningful output in the current implementation. Rules 1 and 4 never fire. Rules 2 and 3 duplicate what the merger already does.

---

## 23. Parser (tree-sitter)

**File:** `apps/api/src/parser/treeSitter.js`

(Not a TypeScript file — JavaScript only). Not read directly as it's a `.js` compiled artifact. The grammar is used by the tree-sitter-validator plugin.

---

## 24. Validator Registry & Manager

**File:** `apps/api/src/validators/index.ts` + `manager.ts`

### Validator Loading
`loadValidators()` walks up from `process.cwd()` to find `packages/validators/code/` directory. Loads all subdirectory plugins via `PluginLoader`.

### AI-Only Mode Filter (MVP restriction)
`getValidatorInstances()` filters to ONLY load validators with these IDs/names:
- IDs: `anthropic-claude`, `claude-validator`, `claude-validator-id`, `claude`
- Names: `anthropic-claude`, `claude`, `anthropic`, `claude-validator`, `claude validator`

All other validators (ESLint, TypeScript, tree-sitter, dependency-cruiser) are **silently skipped** in production.
- **FLAG [P1 — Architecture]:** The allowlist is hard-coded. Adding a new validator plugin requires code change to `validators/index.ts`. The plugins that ARE loaded but skipped still appear in logs as "Skipping non-MVP validator: ESLint", etc. — this is confusing for debugging.

### `ValidatorManager` (Singleton)
- `initialize()` calls `getValidatorInstances()`, stores in `this.validators`.
- `getValidators()` throws if not initialized.

---

## 25. Worker Process

**File:** `apps/worker/src/worker.ts`

Agenda-based background job processor. Polls `agendaJobs` collection every 5 seconds (configurable via `AGENDA_POLL_INTERVAL`). Default concurrency: 5 (via `AGENDA_CONCURRENCY`).

### Job Handler: `ai-validation`
Job lock lifetime: 2 minutes.

**Startup sequence:**
1. Connect Mongoose DB (`connectDatabase()`).
2. Initialize DiskCache.
3. Load validators (`loadValidators()` + `validatorManager.initialize()`).
4. Start Agenda polling.

**Per-job execution:**
1. Awaits `validatorsInitPromise` (cold start protection, ~25s window).
2. Acquires concurrency slot via `userConcurrencyService.acquireSlot()` — retries 6× at 5s intervals (30s total).
3. Starts lease renewal interval every 5 minutes.
4. Checks `ValidationCache` (in-memory). On hit: stores result in `job.attrs.data.result`, returns.
5. Calls `orchestrateValidation(content, fileName, language, preferences, mode='async', userId, userPlan)`.
6. Writes result to `ValidationCache`.
7. Deducts credits: `CreditService.deductActual(userId, tokensUsed)` — skipped for BYOK, skipped for anonymous users.
8. Stores result on `job.attrs.data.result` and saves job.
9. `finally`: clears renewal interval, releases concurrency slot.

**Credit deduction path in worker:**
- Worker uses `deductActual` (post-hoc deduction on actual token count).
- Route middleware uses `reserveAndDeduct` (pre-deduction, before job is queued).
- **FLAG [P0 — Financial]:** Async jobs have TWO credit deduction points: once in `checkCreditsMiddleware` (route, `reserveAndDeduct`) when the job is queued, and again in the worker (`deductActual`) when it completes. The route middleware may deduct estimated tokens; the worker deducts actual tokens. This is a confirmed double-billing scenario for async jobs.

---

## 26. Validator Plugins (packages/validators)

### ESLint Validator (`code/eslint/index.js`)
- Runs ESLint programmatically on in-memory content using a virtual file path.
- Skips in `multiFileMode`.
- Timeout: `ESLINT_TIMEOUT_MS` env var (default: no timeout).
- Maps ESLint severity `2` → `'error'`, else `'warning'`.
- Range: `{ startLine, startCol, endLine, endCol }`.
- Returns `{ issues, status: 'succeeded' }` even on timeout/error (error in metadata, empty issues array).

### TypeScript Validator (`code/typescript-validator/index.js`)
Not read in detail. Uses `ts-morph` (via `.ignored_ts-morph` local copy).

### Dependency Cruiser Validator (`code/dependency-cruiser-validator/index.js`)
Not read in detail. Architectural analysis. Currently skipped via `skipArchitectural=true` default.

### Tree-Sitter Validator (`code/tree-sitter-validator/index.js`)
Not read in detail. Syntax/AST analysis.

---

## 27. Validator SDK (packages/validator-sdk)

**Key types from `types.ts`:**
- `ValidatorPlugin`: `id`, `name`, `version`, `type` (static/ai/hybrid/custom), `capabilities`.
- `ValidatorCapabilities.requiresNetwork`: distinguishes local vs remote validators.
- `ValidatorCapabilities.privacyCompliant`: flag, no enforcement.
- `ValidationContext.privacyMode`: passed to validators but not enforced by SDK itself.
- `ValidatorResult`: `{ issues[], metadata: { executionTime, tokensUsed?, costEstimate?, error? } }`.

**`PluginLoader` (`loader.ts`):**
Scans `pluginDirectory` for subdirectories, loads `manifest.json`, instantiates validator class from `manifest.main` entry point.

**`PluginRegistry` (`registry.ts`):**
In-memory map of `pluginId → plugin`. `register()`, `get()`, `getAll()`.

**`BaseValidator` (`baseValidator.ts`):**
Abstract base class. Provides `manifest: PluginManifest`, `priority: number` fields.

---

## 28. Shared Package (packages/shared)

### `hashContent(content, language, validatorVersion, rulesHash, privacyMode)` (utils/hash.ts)
- SHA-256 of `content:language:validatorVersion:rulesHash:privacyMode`.
- Used for cache key generation.

### `generateCacheKey(hash, prefix='val')` (utils/hash.ts)
- Returns `val:{hash}`.

### `calculateConfidence(issues, weights)` (utils/scoring.ts)
- Weighted combination: `staticTrust * 0.35 + agreement * 0.25 + entropy * 0.15 + history * 0.15 + signal * 0.10`.
- `historyWeight` uses placeholder `0.5`, `signalStrength` uses placeholder `0.7`.
- **FLAG [P2 — DataIntegrity]:** History and signal strength components are hardcoded constants. The confidence score is not actually data-driven for these two components.

### `sortIssues(issues)` (utils/scoring.ts)
- Sort: critical → major → minor → info. Then confidence (high first). Then line number.

### `filterIssuesByPriority(issues, maxIssues, prioritizeSecurity=true)` (utils/scoring.ts)
- Security issues (tagged `security` or source = Semgrep) moved to front.

### `redactSensitiveData(content, options)` (utils/redaction.ts)
- Redacts phone numbers if `redactPhones: true`.
- Redacts emails if `redactEmails: true` (default: false in orchestrator call).

### `adjustSeverity(severity, source, confidence)` (utils/scoring.ts)
- Semgrep findings at confidence >0.8 escalate: MINOR→MAJOR, INFO→MINOR.
- Low confidence (<0.3) downgrades: CRITICAL→MAJOR, MAJOR→MINOR, MINOR→INFO.

### Plan Types (`types/user.ts`)
```typescript
export enum UserPlan {
  FREE = 'free',
  PRO = 'pro',
  TEAM = 'team',
  ENTERPRISE = 'enterprise'
}
```

---

## 29. System-Wide Data Flows

### Sync Validation Flow (from VSCode extension)
```
POST /api/validate
  → checkCreditsMiddleware (CreditService.checkAndConsumeQuota + reserveAndDeduct)
  → AbuseProtectionService.checkAndRegisterDevice
  → orchestrateValidation()
      → redactSensitiveData
      → DiskCache.get (cache check)
      → ModelProvider lookup (for BYOK)
      → buildVillaAiInput / sliceFileByLines
      → runValidators (local → AI)
      → mergeResults
      → normalizeAndBuildGraph + reason
      → filterIssuesByPriority
      → logValidation (MongoDB, async with timeout)
      → DiskCache.set
  → return ValidationResult
```

### Async Validation Flow
```
POST /api/validate/async
  → checkCreditsMiddleware (reserveAndDeduct)
  → QueueService.addJob
  → return { jobId }

Worker polls agendaJobs every 5s:
  → orchestrateValidation
  → CreditService.deductActual  ← DOUBLE DEDUCTION with middleware
  → job.attrs.data.result = result

GET /api/validate/status/:jobId
  → QueueService.getJobStatus / getJobResult
```

### Workspace Stream Validation Flow
```
POST /api/workspace/stream
  → ValidationStreamManager.createSession
  → SSE connection established

  Per file (batches of 5, concurrency 10):
    → orchestrateValidation (mode=sync)
    → CreditService.deductActual (fire-and-forget)
    → StreamEvent { type: 'file-complete', result }

  → StreamEvent { type: 'stream-complete' }
```

### PesaPal Payment Flow
```
POST /api/billing/checkout
  → PesaPalService.checkout (getToken + getIpnId + submitOrder)
  → return { orderTrackingId }
  [User redirected to PesaPal payment page externally]

PesaPal GET {PESAPAL_IPN_URL}?orderTrackingId=...
  → [Route handler - not analyzed]
  → PesaPalService.getTransactionStatus
  → [If COMPLETED: CreditService.addCredits / CreditService.setPlan]
```

---

## 30. Flags Summary

### P0 — Critical Blockers

| # | Flag | Location | Issue |
|---|---|---|---|
| P0-1 | Financial: `totalUsed` reset on plan upgrade | `CreditService.setPlan` | Billing history destroyed, no audit trail |
| P0-2 | Financial: `deductActual` can go negative | `CreditService.deductActual` | No floor on credit balance — users can have negative credits with no recovery |
| P0-3 | Financial: `creditsUsed` computed as float | `orchestrator/index.ts:calculateCreditsUsed` | `tokens / 2000` returns float. Downstream integer code will be wrong |
| P0-4 | Financial: double deduction in async path | `worker.ts` + route middleware | `reserveAndDeduct` in middleware + `deductActual` in worker = two deductions for one async job |
| P0-5 | Financial: no IPN signature verification | `PesaPalService` | Anyone who knows the IPN URL can fake a payment confirmation |
| P0-6 | Financial: PesaPal state has no transition guards | `PesaPalService.getTransactionStatus` | No state machine; status strings not validated; `COMPLETED` can be processed multiple times |
| P0-7 | DataIntegrity: two sources of plan limits | `BillingService` vs `config/plans.ts` | Plan limits defined separately in two places and will diverge |

### P1 — Fix Before Launch

| # | Flag | Location | Issue |
|---|---|---|---|
| P1-1 | Security: HTML in email not escaped | `EmailService.sendIssueReport` | `>`, `&`, `"`, `'` not escaped in HTML email body |
| P1-2 | Privacy: `privacyMode` ignored | `orchestrator/index.ts` | `effectivePrivacyMode` is hardcoded to `'third-party-allowed'` |
| P1-3 | Privacy: email addresses not redacted | `orchestrator/index.ts` | `redactEmails: false` — user code with emails sent to AI providers |
| P1-4 | DataIntegrity: DiskCache writes are non-atomic | `DiskCache.set` | Crash during write leaves corrupt JSON file |
| P1-5 | DataIntegrity: ValidationCache eviction is not LRU | `ValidationCache.set` | Oldest-inserted entry evicted (not least-recently-used) |
| P1-6 | Architecture: ValidationCache is in-process only | `ValidationCache` | No Redis — multi-instance deployments each have independent caches |
| P1-7 | Logic: workspace graph ignores root param after init | `WorkspaceGraphManager.getWorkspaceGraphManager` | Multi-workspace scenarios share one graph |
| P1-8 | Financial: credit deduction in stream is fire-and-forget | `ValidationStreamManager.validateFile` | DB outage = free validations |
| P1-9 | Logic: FileWatcherService uses `process.cwd()` for graph | `fileWatcher.handleFileChange` | Wrong workspace root for graph updates |
| P1-10 | Race Condition: `checkAndRegisterDevice` TOCTOU | `AbuseProtectionService` | Two concurrent new-device requests can both pass limit check |
| P1-11 | Architecture: validator allowlist hardcoded | `validators/index.ts` | Adding new validators requires code change |
| P1-12 | DataIntegrity: PesaPal `checkout()` discards `redirectUrl` | `PesaPalService.checkout` | Callers cannot redirect users to payment page |
| P1-13 | Logic: BillingService in-process state | `BillingService` | All subscription/usage data lost on restart |

### P2 — Technical Debt

| # | Flag | Location | Issue |
|---|---|---|---|
| P2-1 | Dead Code: `CreditService.upgradeToPro` | `CreditService` | Legacy wrapper, superseded by `setPlan` |
| P2-2 | Naming: `calculateCost` returns tokens not cost | `CreditService.calculateCost` | Misleading method name |
| P2-3 | Dead Code: `getTrendData` stub | `analyticsService` | Returns empty array, never implemented |
| P2-4 | Dead Code: analytics `fixRate` calculation wrong | `analyticsService.getTopRecurringIssues` | Running average math is incorrect |
| P2-5 | Dead Code: `ChangeAnalyzer.analyze` placeholder | `changeAnalyzer.ts` | Always returns `isMeaningful: true`, `changeType: 'unknown'` |
| P2-6 | Dead Code: `AIReasoningService` simulated only | `aiReasoningService.ts` | No real AI reasoning — rules 1 and 4 never fire, output is meaningless |
| P2-7 | Dead Code: `NormalizationService.normalizeAndBuildGraph` stub | `normalizationService.ts` | `symbol = 'placeholder_symbol'`, graph is empty object |
| P2-8 | Dead Code: merger never rejects low-consensus issues | `merger.ts` | `consensusRejected` is always 0 |
| P2-9 | Dead Code: CSV export not implemented | `analyticsService.exportAnalytics` | Returns hardcoded string |
| P2-10 | Hardcoded: AI model pricing table | `FileDiscoveryService` | Stale prices, missing Claude 3.5/3.7 |
| P2-11 | Hardcoded: validator version `'1.0.2'` in cache key | `orchestrator/index.ts` | Cache not auto-invalidated on rule changes |
| P2-12 | Hardcoded: `BillingService` plan limits diverge | `billingService.ts` | Not connected to `config/plans.ts` |
| P2-13 | Logic: graph incomplete | `WorkspaceGraphManager.buildFileGraph` | Class methods, arrow function class members not extracted |
| P2-14 | Logic: import path matching uses substring | `WorkspaceGraphManager.getAffectedSubgraph` | `auth.ts` falsely matches `auth-utils.ts` |
| P2-15 | Logic: `changeHistory` unbounded growth | `WorkspaceGraphManager.updateFile` | Array grows forever, no cap |
| P2-16 | Logic: `ChunkManager` non-unique chunkId | `ChunkManager.createChunks` | Same-millisecond chunks get duplicate IDs |
| P2-17 | Architecture: fake streaming | `StreamingService.streamAIResponse` | Response simulated by dripping chars, not real AI streaming |
| P2-18 | Accuracy: token estimation heuristic | `TokenOptimizer.estimateTokens` | Code tokens diverge from real tokenizer counts |
| P2-19 | Logic: JSON files excluded from discovery | `FileDiscoveryService.DEFAULT_EXCLUDE_PATTERNS` | `*.json` exclusion prevents validating user JSON config files |
| P2-20 | DataIntegrity: confidence score uses placeholder constants | `scoring.ts:calculateConfidence` | `historyWeight=0.5`, `signalStrength=0.7` are hardcoded, not data-driven |
| P2-21 | Financial: `BillingService.trackUsage` float accumulation | `billingService.ts` | `costEstimate += 0.01` — floating-point drift |
