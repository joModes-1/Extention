# Villa Code — Full Architecture Documentation

> Last updated: 2026-05-27  
> Version: 1.6.1

---

## Overview

Villa Code is an AI-powered code review platform. It consists of three runtime components:

| Component | Tech | Role |
|---|---|---|
| `apps/api` | Express + Socket.IO + Mongoose | HTTP API, WebSocket hub, job enqueuer |
| `apps/worker` | Agenda.js + Mongoose | Job consumer, runs AI validation |
| `extensions/vscode` | VS Code Extension API + Webpack | IDE sidebar, incremental diff cache |

There is also `apps/dashboard` (Next.js) for the web UI and user management.

---

## AI Layer — The Only Processing Layer

Villa Code does **not** use a "3-layer" or multi-model pipeline. There is a single AI layer:

```
User code → Orchestrator → AI Provider (OpenRouter / Anthropic / OpenAI) → Issues
```

The orchestrator (`apps/api/src/orchestrator/index.ts`) selects the right validator plugin, calls the AI model, post-processes the response (normalization, deduplication, sorting), and returns a `ValidationResult`. All intelligence lives in the AI model call — there is no separate rules engine, no local linter layer, no secondary AI pass.

### How the Orchestrator Works

1. **Content arrives** (from HTTP route or worker job)
2. **DiskCache L1 check** — SHA256 key of `content + preferences + plan` → if hit, return cached result immediately (zero AI cost)
3. **Validator selection** — `validatorManager` picks the plugin for the file language
4. **Runner** (`orchestrator/runner.ts`) — calls the plugin which constructs the prompt and calls the AI provider
5. **Post-processing** — normalize, redact sensitive data, sort issues by severity
6. **DiskCache L1 write** — persist result to disk so future identical requests are free
7. **Return** `ValidationResult` → `{ issues[], summary, stats }`

### AI Provider Configuration

Configured via environment variables. The platform runs on **OpenRouter** by default (multi-model gateway):

```env
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=sk-or-v1-...
PLATFORM_BASE_URL=https://openrouter.ai/api/v1
PLATFORM_MODEL=deepseek/deepseek-v4-flash
```

BYOK users store their own provider/model/key in the `ModelProvider` MongoDB collection. The orchestrator reads from there at runtime.

---

## Request Paths

There are two distinct request paths depending on file scope:

### Path A — Single File / Sync (< 5s expected)

```
VS Code Extension
  → POST /api/v1/validate/code   (or /text, /design)
  → authenticate → quotaCheck → creditCheck → abuseProtection → rateLimiter → burstLimiter
  → orchestrateValidation()
  → CreditService.deductActual()
  → ValidationResult returned in HTTP response body
```

Used for: single file validate, quick spot checks.

### Path B — Async Queue (long-running / large files)

```
VS Code Extension
  → POST /api/v1/validate/async
  → authenticate → quotaCheck → creditCheck
  → QueueService.addJob()          ← writes Agenda job to MongoDB
  ← { jobId: "uuid" }              ← response immediately

Worker Process (separate)
  → Agenda polls MongoDB every 1s
  → UserConcurrencyService.acquireSlot()   ← per-user inflight gate
  → DiskCache.get()                        ← L1 cache check
  → orchestrateValidation()                ← AI call
  → DiskCache.set()                        ← cache result
  → CreditService.deductActual()           ← token-accurate billing
  → job.attrs.data.result = { success, result, creditsUsed }
  → job.save()                             ← write result back to MongoDB

VS Code Extension (polling)
  → GET /api/v1/validate/jobs/:jobId/status   every 1s
  → reads job.attrs.data.result from MongoDB
  → when status === 'completed' → unwrap result envelope → display
```

The extension also subscribes to a WebSocket hook (`validation:complete`) so the result is delivered push-style and polling is just a fallback.

### Path C — Workspace Stream (project-wide validation)

```
VS Code Extension
  → POST /api/v1/validate/workspace/stream
  → ValidationStreamManager.createSession()
  → SSE response (text/event-stream)
  → For each file discovered:
      orchestrateValidation() in parallel
      CreditService.deductActual() per file
      SSE event → file-complete
  → SSE event → stream-complete
```

---

## Authentication

All API calls require a JWT bearer token. The auth flow:

### Login

```
POST /api/v1/auth/login  { email, password, machineId }
← { accessToken (30m), refreshToken (7d), user }
```

Tokens are stored in **VS Code SecretStorage** (`context.secrets`), never in `settings.json` or disk.

### Token Refresh

`AuthManager.refreshWithLock()` uses a single in-flight promise to coalesce concurrent 401s:

```
concurrent 401s → all wait on same promise → single POST /auth/refresh
  - 401 from refresh endpoint → forceLogoutOnce() (exactly once, debounced)
  - Network error / 5xx       → return null, keep tokens intact (no logout)
```

Access token: 30 minutes  
Refresh token: 7 days (rotated on each use — new token returned in response body)

### BYOK Authentication

Free-plan users can supply their own AI provider key. The key is stored in SecretStorage (never in settings). At request time:

1. `checkCreditsMiddleware` detects BYOK via `ModelProvider.exists({ userId })` → sets `req.isByok = true`
2. Credit gate and quota gate are both skipped for BYOK users
3. Worker marks `isByok: true` in the Agenda job so credit deduction is also skipped after the AI call

---

## Middleware Stack (Validation Routes)

Every validation request passes through this stack in order:

```
authenticate            ← verify JWT, attach req.user (plan, id, email)
  ↓
quotaCheckMiddleware    ← enforce monthly validation count per plan
  ↓
checkCreditsMiddleware  ← reject if token balance = 0; skip for BYOK
  ↓
abuseProtectionMiddleware ← device fingerprint + pattern detection
  ↓
createRateLimiter()     ← per-user RPM limit (sliding window, 1 min)
  ↓
createBurstLimiter()    ← per-user burst limit (10-second window)
  ↓
route handler           ← orchestrate or enqueue
```

---

## Rate Limiting

Two independent limiters run in series:

### RPM Limiter (`createRateLimiter`)

- Window: **60 seconds**
- Key: `user:<userId>` (or `ip:<ip>` for unauthenticated)
- Limits by plan:

| Plan | RPM | Burst (RPM × 2) |
|---|---|---|
| Free | 10 | 20 |
| Pro | 60 | 120 |
| Team | 120 | 240 |
| Enterprise | 500 | 1000 |

Returns `429 RATE_LIMIT_EXCEEDED` with `Retry-After` header.

### Burst Limiter (`createBurstLimiter`)

- Window: **10 seconds**
- Max per window: `burst / 6` (e.g. Pro = 20 per 10s)
- Key: `burst:user:<userId>`

Returns `429 BURST_LIMIT_EXCEEDED`.

Both limits are read from `config.rateLimits[plan]` and can be tuned via env vars:

```env
RATE_LIMIT_FREE=10
RATE_LIMIT_PRO=60
RATE_LIMIT_TEAM=120
RATE_LIMIT_ENTERPRISE=500
```

---

## Credit System

Credits are stored in MongoDB (`credits` collection). **1 token consumed by the AI = 1 credit deducted.**

### Initial Balances

| Plan | Initial Credits |
|---|---|
| Free | 100,000 |
| Pro | 1,500,000 |
| Team | 5,000,000 |
| Enterprise | Unlimited |

### Deduction Flow

Credits are **not** deducted upfront. The gate checks balance > 0, then deduction happens post-AI using the actual token count the model reports:

```ts
const tokensUsed = result?.stats?.totalTokensUsed ?? 0;
if (!isByok && tokensUsed > 0 && userId) {
  await CreditService.deductActual(userId, tokensUsed);
}
```

This runs in three places:
1. **Sync routes** (`/code`, `/text`, `/design`) — via `deductCreditsForResult()` helper
2. **Stream manager** — after each file in a workspace stream
3. **Worker** (`worker.ts`) — after `orchestrateValidation()` in the Agenda job handler

### Quota vs Credits

Two separate gating mechanisms:

- **Quota** (`quotaCheckMiddleware`) — monthly validation *count* limit per plan (e.g. Free = 100/month, Pro = 2000/month). Enforced via MongoDB atomic increment.
- **Credits** (`checkCreditsMiddleware`) — token balance. Enforced as a pre-flight balance check; deducted post-AI with real token count.

BYOK users bypass **both** gates entirely.

---

## Worker Architecture

The worker is a separate Node.js process that consumes jobs from MongoDB.

### Agenda Job Processing

```
apps/worker/src/worker.ts

startup:
  connectDatabase()          ← Mongoose connection (required for CreditService)
  loadValidators()           ← load validator plugins
  validatorManager.initialize()
  DiskCache.init()

job handler ('ai-validation'):
  UserConcurrencyService.acquireSlot(userId, isByok, userPlan)
    → if not acquired → reschedule +5s, return
  setInterval(renewLease, 5min)   ← keep slot alive for long jobs
  DiskCache.get(cacheKey)         ← check cache before AI
    → if hit → write result to job, return (0 credits)
  orchestrateValidation()         ← AI call
  DiskCache.set(cacheKey, result) ← persist to disk
  CreditService.deductActual()    ← deduct tokens (skipped for BYOK)
  job.attrs.data.result = { success, result, creditsUsed }
  job.save()                      ← extension polls this
  clearInterval(renewLease)
  UserConcurrencyService.releaseSlot()
```

### Scaling Workers

```bash
# PM2 (single VM)
WORKER_REPLICAS=5 pm2 start ecosystem.config.js

# Effective throughput formula:
# total_parallel = WORKER_REPLICAS × AGENDA_CONCURRENCY
# e.g. 5 replicas × 5 concurrency = 25 parallel AI calls
```

Key env vars for the worker:

```env
AGENDA_CONCURRENCY=5          # in-process parallel jobs per worker
AGENDA_POLL_INTERVAL=1 second # how often each worker polls MongoDB
WORKER_REPLICAS=3             # PM2 replica count
```

Agenda uses MongoDB `findAndModify` document-level locking. Multiple worker replicas can run safely — each job is processed by exactly one worker.

---

## Per-User Concurrency Control (`UserConcurrencyService`)

Prevents one user from monopolising the worker pool. Uses a MongoDB `user_concurrency_leases` collection with TTL-indexed documents.

### Inflight Limits (simultaneous AI calls)

| Plan | Inflight | BYOK Inflight |
|---|---|---|
| Free | 1 | 1 |
| Pro | 3 | 1 |
| Team | 5 | 1 |
| Enterprise | 10 | 1 |

### Queued Limits (waiting in MongoDB)

| Plan | Max Queued |
|---|---|
| Free | 3 |
| Pro | 10 |
| Team | 25 |
| Enterprise | 100 |

### Lease Lifecycle

```
acquireSlot() → insert lease document (TTL = 12 min)
  ↓ job runs
renewLease()  → extend TTL every 5 min (for jobs > 12 min)
  ↓ job done
releaseSlot() → delete lease document
```

If a worker crashes, MongoDB's TTL index auto-expires stale leases after 12 minutes — no stuck slots.

---

## Caching

Two independent cache layers:

### L1 — DiskCache (Server-Side)

- **Location**: `<repo-root>/.cache/validations/` (anchored to `__dirname`, not `cwd`, so API and worker share the same directory)
- **Key**: SHA256 of `content + language + preferences + plan`
- **Format**: JSON files, sharded by first 2 hex chars of key (256 subdirs)
- **TTL**: configurable per entry (default 24h, security 2h, AI 6h)
- **Shared**: API server and all worker replicas read/write the same directory on a single VM. For multi-host, set `DISK_CACHE_DIR` to a shared NFS/PVC mount.
- **No Redis**: deliberate — Redis adds operational cost and a single point of failure. Disk is sufficient for the current scale.

```env
DISK_CACHE_DIR=/mnt/shared-cache/validations  # multi-host override
```

### L2 — ClineIncrementalValidator (Client-Side, VS Code Extension)

- **Location**: `<vscode-globalStoragePath>/validation-cache/index.json`
- **Strategy**: line-by-line diff analysis. On file save, compares new content against last-validated snapshot. If only a small region changed, sends only the changed lines to the API rather than the full file.
- **Snapshot store**: per-file content hash + issue list, loaded from disk on extension startup
- **TTL**: entries older than 7 days are expired on load
- **Result**: reduces API calls and credits for incremental edits

---

## WebSocket / Async Hook Delivery

After a job completes in the worker, the result can reach the extension two ways:

### Push — Socket.IO Hook

The extension opens a Socket.IO connection on startup (JWT-authenticated). The API's WebSocket handler fires `validation:complete` to the user's room when a job finishes:

```
worker → job.save() → API WebSocket → socket.emit('validation:complete', result)
           ↑                                  ↓
         MongoDB                         Extension listener
```

The extension's `ValidationClient` listens on `validation:complete`, unwraps the worker envelope (`{ success, result, creditsUsed }`) via `unwrapJobResult()`, and delivers the `ValidationResult` to the incremental validator.

### Fallback — Polling

If the WebSocket hook is delayed or missed, the extension polls `GET /api/v1/validate/jobs/:jobId/status` every **1 second**. On `completed`, it reads `job.attrs.data.result`, unwraps the envelope, and processes the result. 401 responses during polling trigger a token refresh via `refreshWithLock()` rather than immediate logout.

---

## Abuse Protection

`AbuseProtectionService` tracks device fingerprints per user:

- **Fingerprint**: IP address + User-Agent + X-Extension-Id header
- **Detection**: multiple accounts from same device, request pattern anomalies
- **Response**: `403 ABUSE_DETECTED` if triggered; on DB failure, the middleware *allows* the request through (fail-open policy to avoid blocking legitimate users during outages)

---

## Validation Routes

All routes mount under `/api/v1/validate/`:

| Method | Path | Description |
|---|---|---|
| POST | `/code` | Single file sync (code content in body) |
| POST | `/text` | Single text file sync |
| POST | `/design` | Design/UI file sync |
| POST | `/async` | Enqueue for async processing |
| GET | `/jobs/:id/status` | Poll job status |
| POST | `/workspace/stream` | SSE stream for entire workspace |
| POST | `/scoped-sync` | Validate a list of specific files |
| POST | `/git-changes` | Validate only git-dirty files |

---

## Extension Architecture (VS Code)

```
extension.ts                 ← activation, command registration, lazy init
  ├── AuthManager            ← JWT login/logout/refresh, stored in SecretStorage
  ├── SecretsManager         ← API key + BYOK key in SecretStorage (never settings.json)
  ├── ValidationClient       ← HTTP + WebSocket client, polling, token refresh interceptor
  ├── ClineIncrementalValidator ← client-side diff cache, snapshot store
  ├── SidebarViewProvider    ← VS Code WebviewView, sends auth + results to webview HTML
  └── DiagnosticsManager     ← VS Code Problems panel integration
```

### Auth State in the Sidebar

`SidebarViewProvider.sendAuthStatus()` runs on:
- Extension activation
- Every `refreshAuth` message from the webview (triggered by opening Account panel)
- Every post-validation credit refresh (1s after result arrives)
- Every 30s credit balance poll

It reads `authManager.isAuthenticated()`, fetches credit balance from `/api/v1/usage/credits` (15s timeout, 1 retry), then sends `updateAuth` to the webview. The webview renders one of three states:

1. **Not authenticated** — show login / signup
2. **API key only (legacy)** — show key-based status
3. **Fully authenticated** — show email, plan, credit balance

---

## Plans Summary

| Plan | Price | Credits | RPM | Monthly Validations | Queue Priority |
|---|---|---|---|---|---|
| Free | 0 | 100,000 | 10 | 100 | 10 (lowest) |
| Pro | UGX 500/mo | 1,500,000 | 60 | 2,000 | 3 |
| Team | Contact | 5,000,000 | 120 | 10,000 | 2 |
| Enterprise | Contact | Unlimited | 500 | Unlimited | 1 (highest) |

Queue priority is an Agenda job attribute — lower number = picked up first when the worker has capacity.

---

## Environment Variables Reference

### API (`apps/api/.env`)

```env
PORT=3001
NODE_ENV=production
MONGODB_URI=mongodb+srv://...
DB_NAME=villa_db
JWT_SECRET=<min 32 chars>
JWT_EXPIRY=30m
REFRESH_EXPIRY=7d
CORS_ORIGINS=https://your-dashboard.com
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=sk-or-v1-...
PLATFORM_BASE_URL=https://openrouter.ai/api/v1
PLATFORM_MODEL=deepseek/deepseek-v4-flash
DISK_CACHE_DIR=                            # blank = <repo>/.cache/validations
RATE_LIMIT_FREE=10
RATE_LIMIT_PRO=60
RATE_LIMIT_TEAM=120
RATE_LIMIT_ENTERPRISE=500
DISABLED_VALIDATORS=typescript-validator   # comma-separated
```

### Worker (`apps/worker/.env`)

```env
MONGODB_URI=mongodb+srv://...              # MUST match API's URI
DB_NAME=villa_db
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=sk-or-v1-...
PLATFORM_BASE_URL=https://openrouter.ai/api/v1
PLATFORM_MODEL=deepseek/deepseek-v4-flash
QUEUE_DRIVER=agenda
AGENDA_CONCURRENCY=5
AGENDA_POLL_INTERVAL=1 second
DISK_CACHE_DIR=                            # MUST match API's value
DISABLED_VALIDATORS=typescript-validator
```

---

## Security Measures

- **Path traversal prevention** — all file reads resolve to absolute paths and verify they're within the workspace root before `fs.readFile`
- **Command injection prevention** — `execFileAsync(git, [...args])` never interpolates user input into a shell string; workspace root validated against suspicious character regex before passing to git
- **JWT signature verification** — `jwt.verify()` with `algorithms: ['HS256']` on every request; client-side decode (`Buffer.from(parts[1], 'base64url')`) used only for UI expiry checks, never trusted as auth
- **API keys in SecretStorage** — never written to `settings.json`; migrated from config on first run
- **BYOK key never queued** — `QueueService.computeJobData()` strips `apiKey` field, stores only `isByok: boolean`
- **Single-use refresh tokens** — rotated refresh token persisted to SecretStorage on each refresh response
- **Fail-open abuse protection** — DB errors allow the request through to avoid locking users out during outages

---

## Deployment (Render.com / PM2)

The `render.yaml` defines two services: `api` (web service) and `worker` (background worker). Locally, `ecosystem.config.js` runs both with PM2:

```bash
# Build
cd apps/api && npm run build
cd apps/worker && npm run build

# Start (production)
WORKER_REPLICAS=3 pm2 start ecosystem.config.js

# Monitor
pm2 monit
pm2 logs worker
```

Total parallel AI calls = `WORKER_REPLICAS × AGENDA_CONCURRENCY`. Start at 3 × 5 = 15 and increase `WORKER_REPLICAS` if queue depth stays elevated.
