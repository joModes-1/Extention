# Phase 4 — Discovered API Endpoints

**Generated**: 2026-06-12
**Scope**: `apps/api` (Express) + `apps/dashboard` (Next.js API routes)
**Base API Version**: `v1` (set via `API_VERSION` env; default `v1`)
**Full base path**: `/api/v1`

---

## Table of Contents

1. [Global Middleware & Server Config](#1-global-middleware--server-config)
2. [CORS Configuration](#2-cors-configuration)
3. [Route Mounting Summary](#3-route-mounting-summary)
4. [Auth Routes — `/api/v1/auth`](#4-auth-routes)
5. [Validate Routes — `/api/v1/validate`](#5-validate-routes)
6. [Usage Routes — `/api/v1/usage`](#6-usage-routes)
7. [Admin Routes — `/api/v1/admin`](#7-admin-routes)
8. [Agent Routes — `/api/v1/agent`](#8-agent-routes)
9. [Feedback Routes — `/api/v1/feedback`](#9-feedback-routes)
10. [Health Routes — `/api/v1/health`](#10-health-routes)
11. [Model Providers Routes — `/api/v1/model-providers`](#11-model-providers-routes)
12. [Plan Routes — `/api/v1/plan`](#12-plan-routes)
13. [Autofix Routes — `/api/v1/autofix`](#13-autofix-routes)
14. [GitHub PR Review Routes — `/api/github-pr`](#14-github-pr-review-routes)
15. [WebSocket Events](#15-websocket-events)
16. [Dashboard Next.js API Routes](#16-dashboard-nextjs-api-routes)
17. [Middleware Reference](#17-middleware-reference)
18. [Flags & Findings](#18-flags--findings)

---

## 1. Global Middleware & Server Config

Applied to every request (in order), via `apps/api/src/server.ts`:

| Middleware | Purpose |
|---|---|
| `helmet()` | Sets security HTTP headers (CSP, HSTS, etc.) |
| `cors({ origin: config.api.corsOrigins, credentials: true })` | Cross-origin policy, see section 2 |
| `compression()` | gzip/brotli response compression |
| `express.json({ limit: '10mb' })` | JSON body parser, 10 MB limit |
| `express.urlencoded({ extended: true, limit: '10mb' })` | URL-encoded form parser, 10 MB limit |
| `morgan('combined')` | HTTP access logging to Winston |
| `errorHandler` (last) | Centralised error response formatter |

**Note**: There is NO global rate limiter applied in `server.ts`. Rate-limiting is applied per-route inside the validate router only.

---

## 2. CORS Configuration

- **Origins**: `config.api.corsOrigins` — sourced from `CORS_ORIGINS` env var (comma-separated list).
- **Development default**: `['http://localhost:3000']`
- **Production**: empty array if `CORS_ORIGINS` not set (with a console warning). This means in production an unconfigured deployment will reject all cross-origin requests silently — relying on a warning rather than a startup failure.
- **Credentials**: `true` — allows cookies/Authorization headers cross-origin.
- **Socket.IO CORS**: same `corsOrigins` array, methods `['GET', 'POST']`.

---

## 3. Route Mounting Summary

| Mount Point | Router File | Notes |
|---|---|---|
| `GET /health` | inline in server.ts | No auth; lightweight startup check |
| `/api/github-pr` | `integrations/github-pr-review` | Only mounted when `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` are all set |
| `/api/v1/auth` | `routes/auth.ts` | |
| `/api/v1/validate` | `routes/validate.ts` | |
| `/api/v1/feedback` | `routes/feedback.ts` | |
| `/api/v1/usage` | `routes/usage.ts` | |
| `/api/v1/health` | `routes/health.ts` | |
| `/api/v1/model-providers` | `routes/modelProviders.ts` | |
| `/api/v1/plan` | `routes/plan.ts` | |
| `/api/v1/agent` | `routes/agent.ts` | |
| `/api/v1/admin` | `routes/admin.ts` | |
| `/api/v1/autofix` | `integrations/autofix/router.ts` | |
| `GET /api/v1` | inline in routes/index.ts | API index / self-documentation |

---

## 4. Auth Routes

Base: `/api/v1/auth`

---

### `POST /api/v1/auth/register`

**Purpose**: Create a new user account. Sends a 6-digit email verification code.

**Middleware**: `validateRequest(registerSchema)`

**Request body**:
```json
{
  "email": "string (email)",
  "password": "string (min 8, max 128 chars)",
  "organization": "string (optional)",
  "machineId": "string (optional, hashed with SHA-256 before storage)"
}
```

**Response 201**:
```json
{
  "success": true,
  "data": {
    "emailVerificationRequired": true,
    "email": "user@example.com",
    "message": "Account created. Check your email for a 6-digit verification code."
  }
}
```

**Side effects**:
- Creates `User` document in MongoDB
- Generates API key, stores only its SHA-256 hash (`apiKeyHashes` array)
- Calls `CreditService.initializeUser()` to create credit record
- Sends verification email (non-blocking, fire-and-forget)

**Error cases**:
- `409 USER_EXISTS` — email already registered
- `400 VALIDATION_ERROR` — schema failure

**Rate limiting**: None applied.

---

### `POST /api/v1/auth/verify-email`

**Purpose**: Verify email with 6-digit code; returns tokens and a new API key on success.

**Middleware**: None (no schema validation applied).

**Request body**:
```json
{
  "email": "string",
  "code": "string (6 digits)"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "accessToken": "JWT string",
    "refreshToken": "JWT string",
    "apiKey": "plaintext API key (only time it is returned)",
    "user": { "id": "...", "email": "...", "plan": "...", "role": "..." }
  }
}
```

**Side effects**:
- Sets `emailVerified = true`, clears verification code fields
- Generates a second API key, appends its hash to `apiKeyHashes`

**Error cases**:
- `400 VALIDATION_ERROR` — missing email or code
- `400 INVALID_CODE` — wrong code or user not found
- `400 CODE_EXPIRED` — code older than 15 minutes
- `400 ALREADY_VERIFIED` — email already verified

**Rate limiting**: None applied.

---

### `POST /api/v1/auth/resend-verification`

**Purpose**: Re-issue a fresh 6-digit verification code.

**Middleware**: None.

**Request body**: `{ "email": "string" }`

**Response 200**: `{ "success": true, "data": { "message": "..." } }` (same message whether user exists or not — privacy-safe enumeration prevention)

**Side effects**: Updates verification code and expiry; sends email (non-blocking).

**Error cases**:
- `400 VALIDATION_ERROR` — missing email
- `400 ALREADY_VERIFIED`

**Rate limiting**: None. No rate limit on resend — this endpoint can be used to flood email.

---

### `POST /api/v1/auth/login`

**Purpose**: Authenticate user; returns JWT access + refresh tokens.

**Middleware**: `validateRequest(LoginRequestSchema)`

**Request body**:
```json
{
  "email": "string (email)",
  "password": "string (min 8 chars)",
  "machineId": "string (optional)"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "accessToken": "JWT (15m default expiry)",
    "refreshToken": "JWT (7d default expiry)",
    "user": { "id": "...", "email": "...", "plan": "...", "role": "...", "name": "..." }
  }
}
```

**Side effects**:
- If email unverified: issues a new verification code + email, returns `403 EMAIL_NOT_VERIFIED`
- If `machineId` provided (non-dev): binds machine hash to account or validates existing binding

**Error cases**:
- `401 INVALID_CREDENTIALS`
- `403 EMAIL_NOT_VERIFIED`
- `403 MACHINE_MISMATCH` — account already bound to different device
- `403 MACHINE_ALREADY_REGISTERED` — device already bound to another account

**Rate limiting**: None applied.

---

### `POST /api/v1/auth/refresh`

**Purpose**: Exchange a valid refresh token for a new access token.

**Middleware**: `validateRequest(RefreshTokenSchema)`

**Request body**: `{ "refreshToken": "string" }`

**Response 200**: `{ "success": true, "data": { "accessToken": "JWT" } }`

**Error cases**:
- `401 INVALID_TOKEN` — token type not `refresh`
- `401 USER_NOT_FOUND`
- JWT verify errors (expired, malformed)

**Rate limiting**: None applied.

---

### `GET /api/v1/auth/me`

**Purpose**: Return authenticated user's profile (minus sensitive fields).

**Middleware**: `authenticate`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "user": { /* User document excluding password, apiKeys, apiKeyHashes */ }
  }
}
```

**Error cases**: `401`, `404 USER_NOT_FOUND`

---

### `PATCH /api/v1/auth/profile`

**Purpose**: Update user's display name.

**Middleware**: `authenticate`, `validateRequest(updateProfileSchema)`

**Request body**: `{ "name": "string (1–80 chars)" }`

**Response 200**: `{ "success": true, "data": { "user": { ... } } }`

**Side effects**: Saves `name` field on `User` document.

---

### `POST /api/v1/auth/change-password`

**Purpose**: Change authenticated user's password.

**Middleware**: `authenticate`, `validateRequest(changePasswordSchema)`

**Request body**:
```json
{
  "currentPassword": "string (min 8)",
  "newPassword": "string (min 8)"
}
```

**Response 200**: `{ "success": true }`

**Side effects**: Saves new password (pre-save hook hashes it via bcrypt).

**Error cases**: `400 INVALID_PASSWORD`

---

### `GET /api/v1/auth/preferences`

**Purpose**: Get user notification and other preferences.

**Middleware**: `authenticate`

**Response 200**: `{ "success": true, "data": { "preferences": { ... } } }`

---

### `PATCH /api/v1/auth/preferences/notifications`

**Purpose**: Update notification preferences.

**Middleware**: `authenticate`, `validateRequest(updateNotificationPrefsSchema)`

**Request body**:
```json
{
  "email": "boolean (optional)",
  "inApp": "boolean (optional)",
  "webhook": "string URL or empty string (optional)"
}
```

**Response 200**: `{ "success": true, "data": { "notifications": { ... } } }`

---

### `POST /api/v1/auth/bind-machine`

**Purpose**: Bind extension machine ID to the authenticated account (called after browser OAuth login).

**Middleware**: `authenticate`

**Request body**: `{ "machineId": "string" }`

**Response 200**: `{ "success": true }`

**Side effects**: Saves `registeredMachineId` (SHA-256 hash) to `User` document.

**Error cases**: `403 MACHINE_MISMATCH`, `403 MACHINE_ALREADY_REGISTERED`

---

### `POST /api/v1/auth/api-key`

**Purpose**: Generate and return a new API key for the authenticated user (plaintext returned once only, hash stored).

**Middleware**: `authenticate`

**Response 200**:
```json
{
  "success": true,
  "data": { "apiKey": "plaintext_key_shown_once" }
}
```

**Side effects**: Appends new `{ hash, createdAt, lastUsedAt }` entry to `user.apiKeyHashes`. Old keys are NOT revoked.

**Rate limiting**: None applied.

---

## 5. Validate Routes

Base: `/api/v1/validate`

**Common middleware chain for AI-consuming endpoints**: `authenticate` → `abuseProtectionMiddleware` → `quotaCheckMiddleware` → `checkCreditsMiddleware` → `validateRequest(schema)`

---

### `POST /api/v1/validate/discover`

**Purpose**: Scan workspace for files; return count, size, language breakdown, and cost estimate before validation starts (Phase 1 of streaming pipeline).

**Middleware**: `validateRequest(discoverySchema)` — **NO `authenticate`** applied.

**Request body**:
```json
{
  "workspaceRoot": "string (required)",
  "includePattern": "string (optional glob)",
  "maxFiles": "integer 1–10000 (optional, clamped to 5000)",
  "aiModel": "string (optional, for cost estimation)"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "fileCount": 42,
    "totalLines": 12000,
    "totalSizeBytes": 450000,
    "estimatedCost": 1.23,
    "estimatedTimeSeconds": 60,
    "costBreakdown": { ... },
    "files": [ { "path": "...", "relativePath": "...", "size": 0, "language": "...", "isEntryPoint": false, "lineCount": 0 } ],
    "largeFiles": [...],
    "entryPoints": [...],
    "languages": { "typescript": 20, "javascript": 5 }
  }
}
```

**Rate limiting**: None.

---

### `POST /api/v1/validate/stream`

**Purpose**: Single-file streaming validation via SSE; uses standard orchestration internally.

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(streamingSchema)`

**Request body**:
```json
{
  "content": "string (file content)",
  "fileName": "string (optional)",
  "language": "string (optional)",
  "preferences": {
    "severityThreshold": "error|warning|info|hint (optional)",
    "includeSuggestions": "boolean (optional)",
    "maxIssues": "integer 1–1000 (optional)"
  }
}
```

**Response**: Server-Sent Events (SSE) stream. Events:
- Thinking status event
- `complete` event with issues array and credit stats

**Side effects**: Deducts credits after AI call.

---

### `POST /api/v1/validate/sync`

**Purpose**: Synchronous validation — queues job, polls until complete, returns result.

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(ValidationRequestSchema)`

**Request body**: `ValidationRequest` schema (content, fileName, language, preferences, fileType, validationScope)

**Response 200**:
```json
{
  "success": true,
  "data": {
    "issues": [...],
    "summary": { ... },
    "stats": { "totalTokensUsed": 0, "latencyMs": 0 }
  }
}
```

**Side effects**:
- Enqueues job to `queueService`
- Polls with 200ms interval indefinitely
- Deducts credits after completion

**Error cases**: `429 QUEUE_FULL`, `500 JOB_FAILED`

**Note**: The infinite polling loop inside the HTTP handler can hold an Express worker indefinitely until timeout or completion — no request timeout is applied.

---

### `POST /api/v1/validate/scoped-sync`

**Purpose**: Validate multiple files by scope — either git-changed files or a specific list.

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(scopedSyncSchema)`

**Request body**:
```json
{
  "scope": {
    "mode": "git-changed | files",
    "files": ["relative/path.ts"],
    "includeRelated": false,
    "maxDepth": 2,
    "maxFiles": 25
  },
  "preferences": { ... }
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "files": [ { "fileName": "...", "issues": [...], "summary": {...}, "stats": {...} } ],
    "meta": { "scope": { "mode": "...", "includeRelated": false, "maxDepth": 2, "maxFiles": 25, "fileCount": 3 } }
  }
}
```

**Side effects**: One AI call per file; credits deducted per file. Uses `Promise.all()` so N files = N parallel AI calls.

**Error cases**: `400 NO_FILES`, `400 GIT_STATUS_FAILED`, `429 QUEUE_FULL`

---

### `POST /api/v1/validate/async`

**Purpose**: Enqueue validation job; return jobId immediately (non-blocking).

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(ValidationRequestSchema)`

**Request body**: Same as `/sync`.

**Response 202**:
```json
{
  "success": true,
  "data": { "jobId": "uuid", "status": "queued", "estimatedTime": 5000 }
}
```

**Side effects**: Adds job to `queueService`.

**Error cases**: `429 QUEUE_FULL`

---

### `GET /api/v1/validate/result/:jobId`

**Purpose**: Poll async job result.

**Middleware**: `authenticate`

**Path params**: `jobId: string`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "jobId": "...",
    "status": "queued|active|completed|failed",
    "result": { ... } | null,
    "progress": null
  }
}
```

**Error cases**: `404 JOB_NOT_FOUND`, `403 ACCESS_DENIED` (userId mismatch)

---

### `POST /api/v1/validate/batch`

**Purpose**: Enqueue up to 100 files as individual async jobs under a shared batchId.

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(batchValidationSchema)`

**Request body**:
```json
{
  "files": [
    { "fileName": "string", "fileType": "string (optional)", "language": "string (optional)", "content": "string" }
  ],
  "preferences": { ... }
}
```
Max 100 files.

**Response 202**:
```json
{
  "success": true,
  "data": { "batchId": "batch_1234567890", "jobIds": ["uuid1", "uuid2"], "fileCount": 2 }
}
```

**Side effects**: Iterates files in loop adding jobs one at a time — potential N+1 queue writes.

**Error cases**: `429 QUEUE_FULL`

---

### `POST /api/v1/validate/code`

**Purpose**: Synchronous code validation (alias of sync, sets `fileType = 'code'`).

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(ValidationRequestSchema)`

**Request body**: Same as `ValidationRequestSchema`.

**Response 200**: `{ "success": true, "data": { issues, summary, stats } }`

---

### `POST /api/v1/validate/text`

**Purpose**: Synchronous text/prose validation (alias of sync, sets `fileType = 'text'`).

**Middleware**: Same chain as `/code`.

**Request/Response**: Same shapes.

---

### `POST /api/v1/validate/design`

**Purpose**: Synchronous design-file validation (alias of sync, sets `fileType = 'design'`).

**Middleware**: Same chain as `/code`.

**Request/Response**: Same shapes.

---

### `POST /api/v1/validate/stream-session`

**Purpose**: Create a streaming validation session using file paths on the server's filesystem.

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(streamSessionSchema)`

**Request body**:
```json
{
  "workspaceRoot": "string",
  "filePaths": ["path/to/file.ts"],
  "userPlan": "free|pro|team (ignored — JWT plan used instead)",
  "options": {
    "maxConcurrency": 3,
    "batchSize": 5,
    "enablePrioritization": true,
    "cacheValidations": true,
    "stopOnError": false
  }
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "sessionId": "uuid",
    "fileCount": 5,
    "estimatedCost": 0.5,
    "estimatedTimeSeconds": 12,
    "streamUrl": "/api/v1/validate/stream/<sessionId>"
  }
}
```

---

### `GET /api/v1/validate/stream/:sessionId`

**Purpose**: SSE endpoint to stream real-time validation progress for a session.

**Middleware**: `authenticate`

**Path params**: `sessionId: string`

**Response**: SSE stream with events: `connected`, `ping`, `stream-complete`, `stream-error`, per-file validation events.

**Side effects**: Cancels stream on client disconnect if session is running.

---

### `GET /api/v1/validate/stream/:sessionId/status`

**Purpose**: Polling fallback to get stream session status.

**Middleware**: **NONE** — no `authenticate`.

**Path params**: `sessionId: string`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "progress": { ... },
    "results": [ /* last 10 results */ ]
  }
}
```

**Error cases**: `404` — session not found.

---

### `POST /api/v1/validate/stream-session-files`

**Purpose**: Create a streaming validation session with inline file contents (for remote API / extension).

**Middleware**: `authenticate`, `abuseProtectionMiddleware`, `quotaCheckMiddleware`, `checkCreditsMiddleware`, `validateRequest(streamSessionFilesSchema)`

**Request body**:
```json
{
  "files": [
    { "path": "string", "relativePath": "string", "content": "string", "language": "string" }
  ],
  "userPlan": "free|pro|team (ignored — JWT plan used)",
  "options": { ... }
}
```

**Response 200**: Same shape as `stream-session`.

---

### `DELETE /api/v1/validate/stream/:sessionId`

**Purpose**: Cancel an active stream session.

**Middleware**: **NONE** — no `authenticate`.

**Response 200**: `{ "success": true|false, "data": { "cancelled": true|false } }`

---

## 6. Usage Routes

Base: `/api/v1/usage`

All usage routes require `authenticate`.

---

### `GET /api/v1/usage`

**Purpose**: Current month's validation counts, quota, and rate-limit config for authenticated user.

**Response 200**:
```json
{
  "success": true,
  "data": {
    "plan": "free",
    "usage": { "total": 12, "ai": 3, "currentRateLimit": 0 },
    "quota": { "total": 100, "ai": 25 },
    "resetDate": "2026-07-01T00:00:00.000Z",
    "rateLimits": { "rpm": 10, "burst": 20 }
  }
}
```

---

### `GET /api/v1/usage/history`

**Purpose**: Daily aggregated validation history.

**Query params**: `days: number (default 30)`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "history": [
      { "date": "ISO", "total": 5, "linesReviewed": 200, "cacheHits": 1, "avgLatency": 1200, "errors": 0, "cacheHitRate": 0.2 }
    ]
  }
}
```

---

### `GET /api/v1/usage/stats`

**Purpose**: All-time validation statistics for the authenticated user.

**Response 200**:
```json
{
  "success": true,
  "data": {
    "totalValidations": 100,
    "successfulValidations": 95,
    "successRate": 0.95,
    "avgLatency": 1500,
    "topLanguages": [ { "language": "typescript", "count": 50 } ],
    "severityDistribution": { "critical": 5, "major": 20, "minor": 40, "info": 10 }
  }
}
```

---

### `GET /api/v1/usage/credits`

**Purpose**: Current credit balance for authenticated user.

**Response 200**:
```json
{
  "success": true,
  "data": {
    "creditBalance": 4.5,
    "totalUsed": 1.2,
    "plan": "pro"
  }
}
```

---

## 7. Admin Routes

Base: `/api/v1/admin`

**All routes require `authenticate` + `requireAdmin` (role check). Both applied as router-level `use()` — no route bypasses this.**

---

### `GET /api/v1/admin/stats`

**Purpose**: Platform-wide dashboard statistics.

**Response 200**:
```json
{
  "success": true,
  "data": {
    "totalValidations": 5000,
    "todayValidations": 42,
    "activeUsers": 15,
    "cacheHitRate": 0.35,
    "avgLatency": 1200,
    "errorRate": 0.02
  }
}
```

---

### `GET /api/v1/admin/validations/recent`

**Purpose**: Paginated list of recent validations across all users.

**Query params**: `limit: number (max 200, default 50)`, `offset: number (default 0)`

**Response 200**: Paginated array of `{ id, userId, fileName, language, status, issueCount, cacheHit, latencyMs, createdAt }` + pagination metadata.

---

### `GET /api/v1/admin/validations/:id`

**Purpose**: Full details for a single validation including all issues.

**Path params**: `id: string (MongoDB ObjectId)`

**Response 200**: Validation document + array of `ValidationResult` issues.

---

### `GET /api/v1/admin/analytics/usage`

**Purpose**: Daily aggregated usage analytics across all users.

**Query params**: `days: number (max 90, default 7)`

**Response 200**: Array of `{ _id: "YYYY-MM-DD", count, avgLatency, cacheHits, errors }` sorted by date.

---

### `GET /api/v1/admin/users`

**Purpose**: Paginated list of all users with credit balance and BYOK flag.

**Query params**: `limit: number (max 200, default 50)`, `offset: number (default 0)`

**Response 200**: User array (password and apiKeyHashes excluded) + `creditBalance`, `validationsThisMonth`, `hasByok` per user.

**Side effects**: Makes 3 DB queries per page load (users, credits, BYOK providers) — not N+1 due to `$in` queries.

---

### `PATCH /api/v1/admin/users/:id/plan`

**Purpose**: Override a user's plan.

**Request body**: `{ "plan": "free|pro|team|enterprise" }`

**Response 200**: `{ "success": true, "data": { "id": "...", "plan": "...", "creditBalance": 0 } }`

**Side effects**: Updates `User.plan` and resets credits via `CreditService.setPlan()`. No payment required.

---

### `DELETE /api/v1/admin/users/:id`

**Purpose**: Hard-delete a user account and all associated records.

**Side effects**: Hard-deletes `User`, `Credit`, and `ModelProvider` documents. Does NOT delete `Validation` or `ValidationResult` records.

**Error cases**: `400` — cannot delete self; `404` — user not found.

---

### `PATCH /api/v1/admin/users/:id/role`

**Purpose**: Change a user's role (e.g., promote to `admin`).

**Request body**: `{ "role": "user|admin|..." }`

**Response 200**: `{ "success": true, "data": { "id": "...", "role": "..." } }`

---

## 8. Agent Routes

Base: `/api/v1/agent`

---

### `POST /api/v1/agent/plan`

**Purpose**: Natural-language routing for the CLI chatbot — returns a structured scope/file plan using the platform AI (OpenRouter/Anthropic).

**Middleware**: `authenticate`

**Request body**:
```json
{
  "message": "string (max 4000 chars)",
  "candidateFiles": ["relative/path.ts"] // max 300 entries
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "scope": "file|files|project|git-changed|none",
    "paths": ["src/index.ts"],
    "patterns": ["*.ts"],
    "reply": "I'll review that file for you.",
    "fallback": true // only present when platform key not configured
  }
}
```

**Side effects**: Makes an outbound call to the configured AI platform (`PLATFORM_API_KEY` env). No DB writes.

**Rate limiting**: None applied.

---

## 9. Feedback Routes

Base: `/api/v1/feedback`

All routes require `authenticate`.

---

### `POST /api/v1/feedback/report`

**Purpose**: Submit a bug/feature/billing report email to the admin inbox.

**Middleware**: `authenticate`, `validateRequest(reportSchema)`

**Request body**:
```json
{
  "type": "bug|feature|billing|other",
  "title": "string (1–200 chars)",
  "description": "string (1–2000 chars)"
}
```

**Response 200**: `{ "success": true, "data": { "message": "Report sent" } }`

**Side effects**: Sends email via `EmailService.sendIssueReport()`.

---

### `POST /api/v1/feedback`

**Purpose**: Submit accept/reject feedback for a specific issue from a validation.

**Middleware**: `authenticate`, `validateRequest(feedbackSchema)`

**Request body**:
```json
{
  "validationId": "string",
  "issueId": "string",
  "accepted": "boolean",
  "rating": "number 1–5 (optional)",
  "comment": "string max 1000 (optional)"
}
```

**Response 200**: `{ "success": true, "data": { "feedback": { ... } } }`

**Side effects**: Upserts `Feedback` document.

**Error cases**: `404 ISSUE_NOT_FOUND`

---

### `GET /api/v1/feedback/:issueId`

**Purpose**: Get authenticated user's feedback for a specific issue.

**Response 200**: `{ "success": true, "data": { "feedback": { ... } | null } }`

---

### `GET /api/v1/feedback`

**Purpose**: Paginated list of all feedback submitted by the authenticated user.

**Query params**: `limit: number (default 100)`, `offset: number (default 0)`

**Response 200**: Array of feedback + total count.

---

### `GET /api/v1/feedback/stats/summary`

**Purpose**: Aggregated acceptance rate and rating stats for the authenticated user.

**Response 200**:
```json
{
  "success": true,
  "data": { "total": 50, "accepted": 35, "rejected": 15, "avgRating": 4.2, "acceptanceRate": 0.7 }
}
```

---

## 10. Health Routes

---

### `GET /health` (server-level shortcut)

**Purpose**: Lightweight server liveness check (no DB check, defined directly in server.ts).

**Middleware**: None.

**Response 200**:
```json
{
  "status": "healthy",
  "version": "v1",
  "uptime": 1234.5,
  "timestamp": "ISO string"
}
```

---

### `GET /api/v1/health`

**Purpose**: Full service health check including database and AI service availability.

**Middleware**: None.

**Response**: `200` if healthy/degraded, `503` if unhealthy.

```json
{
  "status": "healthy|degraded|unhealthy",
  "timestamp": "ISO string",
  "version": "v1",
  "services": {
    "database": true,
    "cache": true,
    "queue": true,
    "ai": { "claude": true }
  },
  "uptime": 1234.5,
  "responseTime": 45
}
```

**Notes**:
- Checks `ANTHROPIC_API_KEY` presence only (not actual API connectivity)
- `cache` and `queue` are hardcoded `true`
- Calls `connectDatabase()` on every request — can trigger a new DB connection

---

## 11. Model Providers Routes

Base: `/api/v1/model-providers`

All routes require `authenticate`.

---

### `GET /api/v1/model-providers`

**Purpose**: List authenticated user's saved BYOK model provider configurations.

**Response 200**: `{ "success": true, "data": [{ provider, name, apiKey (stored plaintext), defaultModel, baseUrl, ... }] }`

---

### `POST /api/v1/model-providers`

**Purpose**: Save a new BYOK provider configuration.

**Middleware**: `authenticate`, `validateRequest(ProviderSchema)`

**Request body**:
```json
{
  "provider": "openai|anthropic|google|azure|openrouter|custom",
  "name": "string (1–80 chars)",
  "apiKey": "string",
  "defaultModel": "string (optional)",
  "baseUrl": "string URL (optional)"
}
```

**Response 201**: `{ "success": true, "data": { ...provider document... } }`

**Side effects**: Creates `ModelProvider` document in MongoDB. API key stored in plaintext in MongoDB.

---

### `PATCH /api/v1/model-providers/:id`

**Purpose**: Update a BYOK provider configuration.

**Request body**: Partial `ProviderSchema`.

**Side effects**: Updates `ModelProvider` document.

**Error cases**: `404 MODEL_PROVIDER_NOT_FOUND`

---

### `DELETE /api/v1/model-providers/:id`

**Purpose**: Delete a BYOK provider configuration. Scoped to requesting user (`userId` filter applied).

**Response 200**: `{ "success": true }`

**Error cases**: `404 MODEL_PROVIDER_NOT_FOUND`

---

### `POST /api/v1/model-providers/models`

**Purpose**: Fetch available models from a provider (uses supplied API key directly; best-effort).

**Middleware**: `authenticate`, `validateRequest(ListModelsSchema)`

**Request body**: `{ "provider": "...", "apiKey": "string", "baseUrl": "string (optional)" }`

**Response 200**: `{ "success": true, "data": { "models": ["gpt-4", ...] }, "warning": { ... } }` (always 200 — provider errors surfaced in `warning`)

**Side effects**: Makes outbound API call to the provider using the client-supplied API key.

---

### `POST /api/v1/model-providers/test`

**Purpose**: Send a test `ping` message to verify a model provider and model are functional.

**Middleware**: `authenticate`, `validateRequest(TestSchema)`

**Request body**: `{ "provider": "...", "apiKey": "string", "model": "string", "baseUrl": "string (optional)" }`

**Response**: `200 { "success": true }` on success, `400 { "success": false, "error": {...}, "debug": { "status": 0, "body": "" } }` on failure.

**Side effects**: Makes outbound API call using client-supplied API key.

---

### `POST /api/v1/model-providers/test-debug`

**Purpose**: Debug endpoint that returns raw Anthropic API response including status and headers.

**Middleware**: `authenticate` only — **no input validation**.

**Request body**: `{ "apiKey": "string", "model": "string" }` (free-form, unvalidated).

**Response 200**:
```json
{
  "success": true,
  "status": 200,
  "headers": { ... },
  "body": "raw response text"
}
```

**Side effects**: Makes outbound call to `https://api.anthropic.com/v1/messages`.

---

## 12. Plan Routes

Base: `/api/v1/plan`

---

### `GET /api/v1/plan/list`

**Purpose**: Public list of all available plans with prices and features.

**Middleware**: None — **public, unauthenticated**.

**Response 200**:
```json
{
  "success": true,
  "data": {
    "plans": [{ "id": "free", "name": "Free", "priceUsd": 0, "priceLabel": "...", "description": "...", "features": [...], "cta": "...", "limits": { "validationsPerMonth": 100, "rpm": 10 } }]
  }
}
```

---

### `GET /api/v1/plan/me`

**Purpose**: Current authenticated user's plan info + credit usage.

**Middleware**: `authenticate`

**Response 200**: Full plan info object + `usage` (validationsThisMonth, validationsLimit, creditBalance, totalCreditsUsed).

---

### `POST /api/v1/plan/upgrade`

**Purpose**: Initiate a PesaPal payment to upgrade plan; returns a payment redirect URL.

**Middleware**: `authenticate`

**Request body**:
```json
{
  "plan": "free|pro|team|enterprise",
  "firstName": "string (optional)",
  "lastName": "string (optional)",
  "phone": "string (optional)",
  "card": "any (optional)"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": { "orderTrackingId": "...", "paymentUrl": "https://pay.pesapal.com/..." }
}
```

**Special cases**:
- `plan = free` → immediate downgrade, no payment
- `plan = enterprise|team` → returns `contact-sales` response
- `plan = pro` → PesaPal checkout initiated at $10 USD

**Side effects**:
- Creates `PendingPayment` document in MongoDB
- Makes outbound call to PesaPal checkout API
- `free` downgrade directly updates `User.plan` and `CreditService.setPlan()`

**Error cases**: `400 Invalid plan`, `400 Plan transition not supported`

---

### `GET /api/v1/plan/ipn`

**Purpose**: PesaPal IPN (Instant Payment Notification) webhook callback.

**Middleware**: **None — fully public, unauthenticated**.

**Query params**: `orderTrackingId: string`, `pesapalNotificationType: string`

**Response 200**: Always 200 (to prevent PesaPal retry storms).

**Side effects** (async, after response sent):
- Queries PesaPal API for transaction status
- On `COMPLETED`: updates `User.plan`, resets credits via `CreditService.setPlan()`, marks `PendingPayment.paidAt`

---

### `GET /api/v1/plan/verify/:orderTrackingId`

**Purpose**: Dashboard polls this after returning from PesaPal redirect to check payment status.

**Middleware**: `authenticate`

**Path params**: `orderTrackingId: string`

**Response 200**:
```json
{ "success": true, "data": { "status": "completed|failed|pending", "plan": "pro", "rawStatus": "..." } }
```

**Side effects** (on `COMPLETED`): Same as IPN — upgrades plan and credits. This means the upgrade can be applied twice if both IPN and `/verify` fire within the same window. The `PendingPayment.paidAt` guard prevents double-upgrade in IPN but `/verify` does not check `paidAt` before calling `findByIdAndUpdate`.

---

### `GET /api/v1/plan/invoices`

**Purpose**: List all payment records for the authenticated user.

**Middleware**: `authenticate`

**Response 200**: Array of `{ id, invoiceNumber, orderTrackingId, plan, amount, currency, status, createdAt, paidAt }`.

---

## 13. Autofix Routes

Base: `/api/v1/autofix`

All autofix routes require `authenticate`.

---

### `POST /api/v1/autofix`

**Purpose**: Start a Cline AI fix task for a specific issue. Reads the file from disk on the server, starts Cline engine, returns taskId.

**Middleware**: `authenticate`

**Request body**:
```json
{
  "workspaceRoot": "string (absolute path on server)",
  "issue": {
    "file": "string (relative path)",
    "message": "string",
    "suggestedFix": {
      "replacement": "string (optional)"
    }
  }
}
```

**Response 200**:
```json
{
  "success": true,
  "data": { "taskId": "uuid", "workspaceId": "base64 slice" }
}
```

**Side effects**:
- Reads file from server filesystem
- Starts Cline engine task with `yoloModeToggled = true` (auto-approves all file edits)
- Saves file snapshot to in-memory store for diff/reject

**Error cases**: `400` — missing fields; `500` — Cline failed to start

---

### `GET /api/v1/autofix/:taskId/status`

**Purpose**: Poll Cline task status.

**Middleware**: `authenticate`

**Path params**: `taskId: string`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "taskId": "...",
    "isActive": false,
    "isStreaming": false,
    "didEditFile": false,
    "didFinishStream": true,
    "consecutiveMistakeCount": 0,
    "lastMessages": [{ "role": "...", "text": "...", "ts": 0 }]
  }
}
```

---

### `GET /api/v1/autofix/:taskId/diff`

**Purpose**: Return unified diff between original snapshot and current file on disk.

**Middleware**: `authenticate`

**Query params**: `workspaceId: string` (required), `file: string` (required), `workspaceRoot: string` (optional, also accepted as `X-Workspace-Root` header)

**Response**: JSON or plain text depending on `Accept` header:
```json
{
  "success": true,
  "data": { "filePath": "...", "diff": "--- a\n+++ b\n...", "hasChanges": true, "beforeLength": 0, "afterLength": 0, "taskRunning": false, "didEditFile": false }
}
```

---

### `GET /api/v1/autofix/:taskId/snapshot`

**Purpose**: Return original file content before Cline made changes.

**Middleware**: `authenticate`

**Query params**: `workspaceId: string` (required), `file: string` (required)

**Response 200**: `{ "success": true, "data": { "filePath": "...", "originalContent": "..." } }`

---

### `POST /api/v1/autofix/:taskId/accept`

**Purpose**: Accept Cline's changes — clears the snapshot, leaving current file intact.

**Middleware**: `authenticate`

**Query params or body**: `workspaceId: string`, `file: string`

**Response 200**: `{ "success": true, "data": { "accepted": true } }`

---

### `POST /api/v1/autofix/:taskId/reject`

**Purpose**: Reject Cline's changes — restores original file from snapshot.

**Middleware**: `authenticate`

**Query params or body**: `workspaceId: string`, `file: string`, `workspaceRoot: string`

**Response 200**: `{ "success": true, "data": { "rejected": true } }`

**Side effects**: Writes original file content back to server filesystem.

**Error cases**: `404` — no snapshot found; `500` — file write failed

---

## 14. GitHub PR Review Routes

Base: `/api/github-pr`

**Mounted only when**: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_WEBHOOK_SECRET` are all set.

---

### `POST /api/github-pr/webhook`

**Purpose**: GitHub App webhook endpoint. Verifies HMAC signature, acknowledges immediately, enqueues PR review job.

**Middleware**: None — **no authentication**. HMAC verification via `X-Hub-Signature-256` header.

**Note**: `GITHUB_WEBHOOK_SKIP_VERIFY=true` env var disables HMAC verification entirely (intended only for local dev — documented in code but dangerous if deployed with).

**Handled events**: `pull_request` with actions `opened`, `synchronize`, `reopened`, `ready_for_review`.

**Response 200**: Immediate ack; processing happens asynchronously via in-process queue.

**Side effects**: Triggers PR review pipeline (fetches diff from GitHub, runs validation, posts check run / inline comments back via GitHub API).

---

### `GET /api/github-pr/health`

**Purpose**: Inspect webhook queue status.

**Middleware**: None — **public, unauthenticated**.

**Response 200**: `{ "ok": true, "queue": { "length": 0, "processing": false, "head": null } }`

---

## 15. WebSocket Events

**Transport**: Socket.IO, same HTTP server as Express.

**Authentication**: JWT via `handshake.auth.token` or `handshake.query.token`, OR API key via `x-api-key` header or `handshake.auth.apiKey`.

**API key auth weakness**: When authenticating via API key, the socket is assigned `userId = "apikey_user_" + first8charsOfKey` and `userPlan = 'free'` — no database lookup is performed to validate the key or find the real user.

### Client-to-Server Events

| Event | Payload | Description |
|---|---|---|
| `subscribe:validation` | `jobId: string` | Join room `job:<jobId>` to receive job updates |
| `unsubscribe:validation` | `jobId: string` | Leave job room |

### Server-to-Client Events

| Event | Description |
|---|---|
| `error` | Error message from auth middleware or handler |
| `validation:progress` | Emitted by `emitToJob()` — job progress updates |
| `validation:complete` | Emitted by `emitToUser()` or `emitToJob()` — job completion |

Rooms used:
- `user:<userId>` — personal room for user-specific events
- `job:<jobId>` — room for job-specific updates

---

## 16. Dashboard Next.js API Routes

The dashboard (`apps/dashboard`) provides its own API layer. Most routes are thin proxies to the Express API backend, handling cookie-based auth (httpOnly `accessToken` + `refreshToken` cookies).

Base URL: `/api` (Next.js App Router)

### Auth Proxy Routes

| Method | Path | Proxies to | Notes |
|---|---|---|---|
| `POST` | `/api/auth/register` | `POST /api/v1/auth/register` | Sets httpOnly cookies on success |
| `POST` | `/api/auth/login` | `POST /api/v1/auth/login` | Sets httpOnly cookies on success |
| `POST` | `/api/auth/logout` | (local only) | Clears cookies, no upstream call |
| `POST` | `/api/auth/refresh` | `POST /api/v1/auth/refresh` | Reads refreshToken from cookie; updates accessToken cookie |
| `GET` | `/api/auth/me` | `GET /api/v1/auth/me` | Auto-refreshes token on 401 |
| `POST` | `/api/auth/verify-email` | `POST /api/v1/auth/verify-email` | Sets cookies on success |
| `POST` | `/api/auth/resend-verification` | `POST /api/v1/auth/resend-verification` | |
| `PATCH` | `/api/auth/profile` | `PATCH /api/v1/auth/profile` | Reads accessToken from cookie |
| `POST` | `/api/auth/change-password` | `POST /api/v1/auth/change-password` | |
| `GET` | `/api/auth/preferences` | `GET /api/v1/auth/preferences` | |
| `PATCH` | `/api/auth/preferences/notifications` | `PATCH /api/v1/auth/preferences/notifications` | |

### Model Provider Proxy Routes

| Method | Path | Proxies to | Notes |
|---|---|---|---|
| `GET` | `/api/model-providers` | `GET /api/v1/model-providers` | Auto-refreshes token on 401 |
| `POST` | `/api/model-providers` | `POST /api/v1/model-providers` | Auto-refreshes token on 401 |
| `PATCH` | `/api/model-providers/[id]` | `PATCH /api/v1/model-providers/:id` | |
| `DELETE` | `/api/model-providers/[id]` | `DELETE /api/v1/model-providers/:id` | |
| `POST` | `/api/model-providers/models` | `POST /api/v1/model-providers/models` | |
| `POST` | `/api/model-providers/test` | `POST /api/v1/model-providers/test` | |

### Health

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/health` | Proxies `GET /api/v1/health`; accessToken attached if present |

### Catch-All Proxy

| Method | Path | Description |
|---|---|---|
| `GET/POST/PUT/PATCH/DELETE` | `/api/v1/[...path]` | Forwards any `/api/v1/*` request to backend; reads accessToken from cookie; auto-refreshes on 401 |

Cookie configuration for all dashboard auth routes:
- `accessToken`: `httpOnly: true`, `sameSite: lax`, `maxAge: 1h`, `secure: true` (production)
- `refreshToken`: `httpOnly: true`, `sameSite: lax`, `maxAge: 30d`, `secure: true` (production)

---

## 17. Middleware Reference

| Middleware | File | Effect |
|---|---|---|
| `authenticate` | `middleware/auth.ts` | Verifies JWT or API key (`x-api-key` header). Attaches `req.user`. |
| `requireAdmin` | `middleware/auth.ts` | Checks `req.user.role === 'admin'`. |
| `abuseProtectionMiddleware` | `middleware/abuseProtection.ts` | Device fingerprinting + abuse pattern detection via `AbuseProtectionService`. Allows on DB error. |
| `quotaCheckMiddleware` | `middleware/quotaCheck.ts` | Enforces per-plan monthly quota; consumes one slot. BYOK users bypass. Returns `429 QUOTA_EXCEEDED`. |
| `checkCreditsMiddleware` | `middleware/creditCheck.ts` | Checks credit balance > 0. BYOK users bypass. Returns `403 INSUFFICIENT_CREDITS`. |
| `validateRequest(schema)` | `middleware/validation.ts` | Zod schema validation of request body. |
| `createRateLimiter()` | `middleware/rateLimiter.ts` | Per-user (or per-IP) rolling-window RPM limiter. Plan-aware limits. |
| `createBurstLimiter()` | `middleware/rateLimiter.ts` | Per-user burst limiter over 10-second window. |
| `errorHandler` | `middleware/errorHandler.ts` | Catches errors and formats consistent JSON error response. |

**Note**: `createRateLimiter()` and `createBurstLimiter()` are imported in `validate.ts` but a comment at line 286 of that file states "Rate limiting disabled — validations are queued via Agenda with per-user concurrency limits". Neither limiter is actually applied to any route.

---

## 18. Flags & Findings

---

### [P0] — `POST /api/v1/validate/discover` has no authentication

**File**: `apps/api/src/routes/validate.ts:297`
**Category**: Security
**Finding**: `/validate/discover` accepts an arbitrary `workspaceRoot` path and scans the server's local filesystem to enumerate files, returning their paths, line counts, sizes, and content snippets — with no `authenticate` middleware.
**Impact**: Any unauthenticated caller can probe the server filesystem for arbitrary paths, extract directory structure and language breakdown, and estimate what files exist. Combined with path traversal this could be used for reconnaissance.
**Fix**: Add `authenticate` as the first middleware on the route. Apply path-containment validation to `workspaceRoot`.

---

### [P0] — `GET /api/v1/validate/stream/:sessionId/status` has no authentication

**File**: `apps/api/src/routes/validate.ts:1047`
**Category**: Security
**Finding**: The stream session status polling endpoint (including `results.slice(-10)` — partial validation output) has no `authenticate` middleware applied.
**Impact**: Any caller who guesses or observes a `sessionId` can read validation results and progress data belonging to another user.
**Fix**: Add `authenticate` middleware. Validate that the requesting user owns the session.

---

### [P0] — `DELETE /api/v1/validate/stream/:sessionId` has no authentication

**File**: `apps/api/src/routes/validate.ts:1150`
**Category**: Security
**Finding**: Stream cancellation endpoint has no `authenticate` middleware.
**Impact**: Any unauthenticated actor who knows (or guesses) a `sessionId` can cancel active validation sessions for other users.
**Fix**: Add `authenticate` and ownership check.

---

### [P0] — `GET /api/v1/plan/ipn` accepts financial state changes with no authentication or request signing beyond query params

**File**: `apps/api/src/routes/plan.ts:170`
**Category**: Security / DataIntegrity
**Finding**: The PesaPal IPN endpoint is fully public. It reads `orderTrackingId` from a query parameter and upgrades the user's plan based solely on calling PesaPal's API. There is no signature verification on the inbound IPN request itself (PesaPal does not sign IPN GET requests the way GitHub signs webhooks).
**Impact**: An attacker who knows an `orderTrackingId` (e.g., by observing the payment URL) can trigger re-queries to PesaPal. More critically, if PesaPal returns `COMPLETED` for any reason the plan upgrade fires. While the guard `paidAt: { $exists: false }` prevents double-application, the endpoint itself can be flooded.
**Fix**: Add IP allowlisting to known PesaPal IPN sender IPs, or migrate to PesaPal's signed callback mechanism if available.

---

### [P0] — `GET /api/github-pr/health` is unauthenticated and exposes queue internals

**File**: `apps/api/src/integrations/github-pr-review/webhook-router.ts:179`
**Category**: Security
**Finding**: Queue inspection endpoint returns queue length, processing state, and head job details (repoFullName, prNumber, prHeadSha) with no authentication.
**Impact**: Exposes internal processing state and repository names/PR numbers to any unauthenticated caller.
**Fix**: Add admin authentication, or remove in production.

---

### [P0] — `ModelProvider.apiKey` stored in plaintext in MongoDB

**File**: `apps/api/src/routes/modelProviders.ts:254` + `GET /api/v1/model-providers` response
**Category**: Security
**Finding**: BYOK API keys are stored in the `ModelProvider` collection without encryption. The `GET /api/v1/model-providers` response returns the `apiKey` field in plaintext to the authenticated user.
**Impact**: A MongoDB data breach, a misconfigured backup, or an admin query dumps every user's third-party API keys (OpenAI, Anthropic, Google, etc.) in cleartext. The GET endpoint also returns keys to the browser which may be logged.
**Fix**: Encrypt API keys at rest using AES-256-GCM with a server-side key. Return only masked keys (last 4 chars) in GET responses. Provide a separate decrypt-for-use path server-side only.

---

### [P1] — `POST /api/v1/plan/verify/:orderTrackingId` can double-apply plan upgrade

**File**: `apps/api/src/routes/plan.ts:228-233`
**Category**: DataIntegrity
**Finding**: When PesaPal status is `COMPLETED`, the verify endpoint calls `User.findByIdAndUpdate` + `CreditService.setPlan()` without first checking `pending.paidAt`. The IPN handler does check `paidAt: { $exists: false }`, but the verify endpoint skips this guard.
**Impact**: If both IPN and the dashboard `/verify` call fire within a short window (both see `paidAt` unset), credits can be re-initialized twice, potentially resetting or multiplying a user's credit balance.
**Fix**: Add `if (pending.paidAt) { ... return already completed ... }` check before the update block in verify, matching the IPN handler pattern. Or use a MongoDB atomic findOneAndUpdate with `paidAt: { $exists: false }` filter.

---

### [P1] — `POST /api/v1/validate/sync` holds HTTP connection indefinitely with an infinite polling loop

**File**: `apps/api/src/routes/validate.ts:472-488`
**Category**: Architecture
**Finding**: The sync endpoint uses `while(true)` polling with 200ms sleep intervals inside an Express request handler. There is no request timeout or maximum wait duration.
**Impact**: A stalled or very slow AI job permanently ties up the HTTP worker. Under load, many concurrent `/sync` requests can exhaust the Node.js event loop or connection pool.
**Fix**: Add a maximum wait timeout (e.g., 120s) and return `202` with the `jobId` if exceeded, instructing the client to poll `/result/:jobId`. Alternatively, use SSE or WebSocket for the completion notification.

---

### [P1] — `POST /api/v1/validate/batch` queues jobs in a sequential loop (N serial DB writes)

**File**: `apps/api/src/routes/validate.ts:761-773`
**Category**: Logic / Performance
**Finding**: The batch endpoint loops over up to 100 files calling `queueService.addJob()` one at a time with `await` inside the loop.
**Impact**: 100-file batch = 100 sequential round-trips to the queue backend before responding. This can take several seconds and increases 429 risk on the queue.
**Fix**: Collect all job data objects first, then call a `queueService.addJobs(jobDataArray)` bulk insert method.

---

### [P1] — No rate limiting on authentication endpoints (`/login`, `/register`, `/refresh`)

**File**: `apps/api/src/routes/auth.ts`
**Category**: Security
**Finding**: Login, register, refresh, resend-verification, and change-password endpoints have no rate limiting middleware applied.
**Impact**: Brute-force password attacks, credential stuffing, OTP enumeration, and email-bombing are all unmitigated.
**Fix**: Apply `createRateLimiter()` (or a stricter per-IP limiter) to `/login`, `/register`, `/resend-verification`, and `/change-password`. Consider exponential backoff after repeated failures.

---

### [P1] — No rate limiting on `/api-key` generation

**File**: `apps/api/src/routes/auth.ts:558`
**Category**: Security
**Finding**: Authenticated users can generate unlimited API keys with no rate limit. Old keys are never revoked.
**Impact**: A compromised access token can be used to pre-generate many API keys that survive password changes or access-token rotation.
**Fix**: Limit API key generation (e.g., max 5 keys per user). Add a DELETE endpoint to revoke individual keys. Apply a rate limiter on the generate endpoint.

---

### [P1] — `POST /api/v1/model-providers/test-debug` has no input validation and echoes raw upstream response

**File**: `apps/api/src/routes/modelProviders.ts:212`
**Category**: Security
**Finding**: The debug endpoint accepts unvalidated `{ apiKey, model }` body, passes the API key to Anthropic, and returns the complete raw response headers and body to the caller. No schema validation is applied.
**Impact**: The endpoint can be used to validate arbitrary API keys against Anthropic, and the full response (which may contain Anthropic billing or account data) is returned to the caller.
**Fix**: Remove this endpoint in production, or gate it behind `requireAdmin`. Apply input validation.

---

### [P1] — `GITHUB_WEBHOOK_SKIP_VERIFY` flag can be left on in a production deployment

**File**: `apps/api/src/integrations/github-pr-review/webhook-router.ts:101`
**Category**: Security
**Finding**: `if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true')` disables all HMAC verification on the GitHub webhook. There is no enforcement preventing this flag being set in production (only a log warning).
**Impact**: If set in production, anyone who discovers the webhook URL can forge GitHub events, triggering AI reviews and posting comments on arbitrary PRs.
**Fix**: Add a hard startup check: `if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true' && process.env.NODE_ENV === 'production') throw new Error(...)`.

---

### [P1] — Autofix runs with `yoloModeToggled = true` — auto-approves all Cline file edits on the server

**File**: `apps/api/src/integrations/autofix/router.ts:98-108`
**Category**: Security / Architecture
**Finding**: The autofix router explicitly sets Cline's `yoloModeToggled = true` which makes `shouldAutoApproveToolWithPath` return `true` unconditionally. This means Cline can write to any file path it is instructed to.
**Impact**: A malicious prompt or prompt-injection in an issue description could cause Cline to overwrite arbitrary files on the server filesystem (not just the target file).
**Fix**: Restrict Cline's allowed write paths to within `workspaceRoot`. Validate the workspace root against an allowlist. Consider sandboxing the Cline process.

---

### [P1] — `/validate/scoped-sync` uses `Promise.all()` for N parallel AI calls with no concurrency cap

**File**: `apps/api/src/routes/validate.ts:609`
**Category**: Architecture
**Finding**: `scoped-sync` calls `orchestrateValidation()` for each file in `Promise.all()`. With `maxFiles` up to 25 and `includeRelated` expansion, this can fire 25 simultaneous AI calls.
**Impact**: Burst AI API cost, potential rate-limiting from the AI provider, and memory pressure under concurrent user load.
**Fix**: Use a concurrency-limited executor (e.g., `p-limit`) matching the plan's allowed concurrency, consistent with `stream-session`'s `maxConcurrency` option.

---

### [P1] — `POST /api/v1/auth/verify-email` has no input validation schema

**File**: `apps/api/src/routes/auth.ts:99`
**Category**: Security
**Finding**: The verify-email endpoint manually checks `if (!email || !code)` but does not use `validateRequest()` with a Zod schema. Type coercion and format validation are absent.
**Impact**: Unexpected input types (e.g., object or array for `code`) bypass the string comparison without throwing, which could lead to incorrect behaviour.
**Fix**: Add a Zod schema: `z.object({ email: z.string().email(), code: z.string().length(6) })` and apply `validateRequest()`.

---

### [P2] — Inconsistent error response shapes across admin routes

**File**: `apps/api/src/routes/admin.ts`
**Category**: Architecture
**Finding**: Admin routes return `res.status(500).json({ success: false, error: 'Failed to get statistics' })` (string) while all other routes return `{ success: false, error: { code: '...', message: '...' } }` (object).
**Impact**: Dashboard and API clients must handle two different error shapes.
**Fix**: Use the centralised `next(error)` pattern with `AppError`, or at minimum use `{ success: false, error: { message: '...' } }` consistently.

---

### [P2] — `GET /api/v1/health` calls `connectDatabase()` on every request

**File**: `apps/api/src/routes/health.ts:28`
**Category**: Architecture
**Finding**: The health check calls `connectDatabase()` each time it runs, which may re-open a new Mongoose connection or produce unnecessary connection pool churn.
**Impact**: Health-check polling (which is typically frequent) adds unnecessary load to the MongoDB connection pool.
**Fix**: Check `mongoose.connection.readyState === 1` instead of calling `connectDatabase()`.

---

### [P2] — WebSocket API-key auth does not validate keys against the database

**File**: `apps/api/src/websocket/index.ts:33-36`
**Category**: Security
**Finding**: When a client authenticates via API key, the socket middleware assigns a synthetic `userId` and `plan` without looking up the key in the `User.apiKeyHashes` collection. Any string passed as `apiKey` is accepted.
**Impact**: WebSocket connections with arbitrary API keys succeed. Room subscriptions (`user:<userId>`) are issued to `apikey_user_<first8chars>` which never matches a real user, so server-side emissions are not received, but the connection itself is not rejected.
**Fix**: Look up and hash the provided API key against `User.apiKeyHashes`, reject if not found, attach the real user document.

---

### [P2] — `GET /api/v1/plan/list` is public but contains plan pricing and feature configuration

**File**: `apps/api/src/routes/plan.ts:22`
**Category**: Architecture
**Finding**: This is intentionally public (pricing pages need it unauthenticated). However, it also exposes internal `limits` fields (validationsPerMonth, rpm) that could help an attacker tune abuse.
**Impact**: Low risk — limits are publicly documented on most SaaS products.
**Fix**: Acceptable as-is; document the intentional public exposure.

---

### [P2] — `apps/dashboard` register route logs email to server console in plaintext

**File**: `apps/dashboard/src/app/api/auth/register/route.ts:16`
**Category**: Security
**Finding**: `console.log('Register attempt:', { email: body.email, organization: body.organization })` logs PII (email address) to stdout on every registration attempt.
**Impact**: Email addresses appear in server logs / log aggregators in plaintext, creating GDPR/privacy exposure.
**Fix**: Remove or redact the console.log, or replace with a structured logger that supports PII masking.
