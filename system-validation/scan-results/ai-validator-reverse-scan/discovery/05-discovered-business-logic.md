# Discovered Business Logic & Domain Services — AI Validator

> **Filled by**: Phase 5 of the reverse scan
> **Source**: All service files, orchestrator, validators, worker
> **Purpose**: Documenting every service method, domain rule, and state machine discovered in code

---

## Service Inventory

### CreditService (apps/api/src/services/CreditService.ts)

| Method | Purpose | Reads | Writes | External Calls | Error Cases |
|---|---|---|---|---|---|
| initializeUser | Create credit record for new user | User plan | Credit collection | None | Duplicate key (handled by upsert) |
| setPlan | Change plan and adjust balance | Credit balance | Credit record | None | Missing user |
| checkAndConsumeQuota | Atomically consume monthly validation slot | Credit record | Credit.validationsThisMonth++ | None | Quota exceeded, missing record |
| refundQuotaSlot | Refund a quota slot on failure | None | Credit.validationsThisMonth-- | None | None (best-effort) |
| reserveAndDeduct | Atomic credit deduction | Credit record | Credit.creditBalance--, totalUsed++ | None | Insufficient balance |
| deductCredits | Deduct credits after AI call | Credit record | Credit.creditBalance-- | None | Insufficient balance |
| deductActual | Deduct exact token count (fire-and-forget) | None | Credit.creditBalance-- | None | None (best-effort) |
| hasCredits | Check if balance > 0 | Credit record | None (initializes if missing) | None | DB error |
| getCreditInfo | Get full credit record | Credit record | None | None | None (returns null) |
| addCredits | Admin add credits | None | Credit.creditBalance++ | None | None |

### QueueService (apps/api/src/services/QueueService.ts)

| Method | Purpose | Uses |
|---|---|---|
| addJob | Create Agenda job with apiKey stripped | Agenda.create(), job.schedule(new Date()), job.save() |
| canEnqueue | Delegate to UserConcurrencyService | UserConcurrencyService.canEnqueue() |
| getJobStatus | Poll job by requestId | Agenda.jobs() |
| getJobResult | Get completed job result | Agenda.jobs() |
| getJobByRequestId | Get job metadata | Agenda.jobs() |
| removeJobImmediately | Cancel job | Agenda.cancel() |
| getQueueStats | Aggregate job counts | Agenda.jobs() + manual counting |
| cleanup | Remove completed jobs > 24h old | Agenda.cancel() |

### AbuseProtectionService (apps/api/src/services/AbuseProtectionService.ts)

| Method | Purpose | Reads | Writes |
|---|---|---|---|
| generateFingerprint | SHA-256 hash of userId + IP + UA + extId | None | None (pure) |
| checkAbuse | Check blocked device, IP limits, device count | DeviceFingerprint | None |
| registerDevice | Upsert device fingerprint | None | DeviceFingerprint |
| checkAndRegisterDevice | Atomic check + register | DeviceFingerprint | DeviceFingerprint |
| blockDevice | Block all devices with matching deviceId | None | DeviceFingerprint.isBlocked |
| getUserDevices | List user's devices | DeviceFingerprint | None |
| removeDevice | Delete device record | None | DeviceFingerprint |

### UserConcurrencyService (apps/api/src/services/UserConcurrencyService.ts)

| Method | Purpose |
|---|---|
| acquireSlot | Insert lease, verify count <= limit, rollback if exceeded |
| releaseSlot | Delete lease document |
| renewLease | Extend lease expiry (called every ~5 min by worker) |
| canEnqueue | Count waiting Agenda jobs for user vs plan limit |
| getInflightCount | Count active leases for user |

### DiskCache (apps/api/src/services/DiskCache.ts)

| Method | Purpose |
|---|---|
| init | Create cache directory |
| get | Read disk cache entry with version + TTL check |
| set | Write cache entry to sharded JSON file |
| delete | Remove cache entry |
| clear | Wipe entire cache directory |

### ValidationCache (apps/api/src/services/ValidationCache.ts)

| Method | Purpose |
|---|---|
| generateKey | SHA-256 hash of content + model + prefs + plan |
| get | In-memory Map lookup with TTL check |
| set | In-memory Map insert with eviction |
| delete / clear | Memory cache management |
| getStats | Cache size report |

### StreamingService (apps/api/src/services/StreamingService.ts)

| Method | Purpose |
|---|---|
| setupStream | Set SSE headers |
| sendChunk | Write SSE data event |
| sendThinkingStatus | Send initial "Analyzing..." status |
| sendToken | Send code token chunk |
| sendError | Send error event and close |
| sendComplete | Send completion event with metadata |
| streamAIResponse | Simulate streaming response (chunked text) |

### PesaPalService (apps/api/src/services/PesaPalService.ts)

| Method | Purpose |
|---|---|
| getToken | Get OAuth token from PesaPal (cached for 4 min) |
| getIpnId | Register IPN URL with PesaPal (cached) |
| submitOrder | Submit payment order to PesaPal |
| getTransactionStatus | Get payment status from PesaPal |
| checkout | Helper: token + IPN + submit in one call |

### EmailService (apps/api/src/services/EmailService.ts)

| Method | Purpose |
|---|---|
| sendIssueReport | Send bug report email to admin |
| sendVerificationCode | Send email verification code to user |

### Worker (apps/worker/src/worker.ts)

| Method | Purpose |
|---|---|
| (job handler) | Process 'ai-validation' Agenda jobs: acquire concurrency slot, check cache, orchestrate validation, deduct credits, release slot |

---

## Orchestrator (apps/api/src/orchestrator/index.ts)

The orchestrator is the heart of the validation pipeline. Key functions:

| Function | Purpose |
|---|---|
| buildStructuralSummary | Extract class/function/method declarations as AI context |
| extractChunk | Slice content by character range for partial validation |
| buildTruthPack | Resolve local imports, build dependency context for AI |
| buildVillaAiInput | Assemble full AI prompt with truth pack + structure + content |
| sliceFileByLines | Split large files (>1100 lines) into overlapping slices |
| runSlicedValidation | Run validation on each slice sequentially with context carryover |
| orchestrateValidation | Main entry point: cache check, file discovery, validator dispatch, result merge |

---

## Business Rules Found in Code

| Rule | File:Line | Description |
|---|---|---|
| BYOK users skip credit checks | creditCheck.ts:41-46 | FREE plan users with their own API key bypass credit system |
| BYOK users skip quota checks | quotaCheck.ts:36-41 | FREE plan BYOK users bypass monthly validation limits |
| BYOK inflight limit is 1 | UserConcurrencyService.ts:21 | BYOK users cap at 1 concurrent validation |
| Paid plan users always use backend credits | creditCheck.ts:41-42 | PRO/TEAM/ENTERPRISE cannot use BYOK |
| Machine binding prevents multi-account | auth.ts:234-267 | First machine to register an account is locked to it |
| File traversal blocked via isSubPath | validate.ts:54-57 | Files outside workspace root are rejected |
| Email verification before full access | auth.ts:213-228 | Unverified emails get 403 with new code sent |
| 3+ accounts from same IP in 24h blocked | AbuseProtectionService.ts:57-69 | Abuse detection for multi-account creation |
| Max 5 devices per user | AbuseProtectionService.ts:18 | Device fingerprint limit |
| Concurrency slot lease TTL 12 min | UserConcurrencyService.ts:23 | Jobs that don't complete in 12 min lose their slot |
| Cache versioning (v1) | ValidationCache.ts:14 | Bump version to invalidate all cached results |
| Token display floor | CreditService.ts:33 | `tokensToCredits` uses Math.floor — creates "bank" of fractions |
| File slice overlap clamped | orchestrator/index.ts:382-387 | Ensures forward progress in slice algorithm |
| Password hashing at 12 rounds | User.ts:133 | Increased from default 10 for better security |
| Enterprise plan has -1 = unlimited | plans.ts:101-106 | Unlimited validations and credits for Enterprise |

---

## Business Logic Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | LOGIC-001 | validate.ts:455-488 | Sync validation busy-polls with no timeout — can hang forever | Add timeout (e.g., 5 min) and abort on expiry |
| P0 | LOGIC-002 | CreditService.ts:410 | deductActual decrements without checking balance — can go negative | Use findOneAndUpdate with $gte guard |
| P1 | LOGIC-003 | userConcurrencyService.ts:80-93 | acquireSlot inserts then checks — TOCTOU race window exists | Use MongoDB findOneAndUpdate with conditional operator instead of insert-then-verify |
| P1 | LOGIC-004 | validate.ts:490-496 | Credit deduction after sync validation uses best-effort fire-and-forget; billing data can be silently lost | Use retry queue for billing failures |
| P1 | LOGIC-005 | worker.ts:84-91 | Worker credit deduction is best-effort with catch and log — silent billing loss | Implement dead-letter queue for failed billing |
| P2 | LOGIC-006 | AbuseProtectionService.ts:37-90 | checkAbuse and registerDevice called separately in middleware — TOCTOU gap | Use checkAndRegisterDevice instead |
| P2 | LOGIC-007 | plans.ts | PLAN_CONFIG defines limits but UPGRADE endpoint only allows FREE -> PRO (hardcoded $10) | Make plan pricing configurable |
| P2 | LOGIC-009 | Multiple files | Console.log used alongside winston logger — inconsistent | Replace all console.log with proper logger calls |
