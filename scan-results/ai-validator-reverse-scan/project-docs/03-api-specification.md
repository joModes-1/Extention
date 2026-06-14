# API Specification — Villa Code (AI Validator)

> Evidence source: discovery phase 04. Scan date 2026-06-12.
> Status: RECONSTRUCTED from source code. No OpenAPI/Swagger spec exists.
> Base URL (production): `https://extention-4ky7.onrender.com`
> Base path: `/api/v1`

---

## Authentication

All protected endpoints require one of:
- `Authorization: Bearer <accessToken>` header
- `accessToken` cookie
- `x-api-key: <rawApiKey>` header (hashed against DB; legacy plaintext path also active — P0 security risk)

Token format: JWT HS256, `sub` = userId, includes `email`, `plan`, `role`.
Access token expiry: 30 minutes. Refresh token: 7 days.

---

## Common Response Shapes

**Success:**
```json
{ "success": true, "data": { ... } }
```

**Error:**
```json
{ "success": false, "error": { "code": "ERROR_CODE", "message": "Human message" } }
```

**Note**: Zod validation errors return `{ error: { code: "VALIDATION_ERROR", message: "Validation failed" } }` — field-level details are computed but discarded (P2 issue).

---

## Rate Limiting

**Currently: NONE applied.** Rate limiter infrastructure exists (`middleware/rateLimit.ts`, `middleware/rateLimiter.ts`) but zero routes apply any limiter. This is a P0 security vulnerability on auth routes and a P1 on all other routes.

Defined plan limits (not enforced at HTTP layer):
| Plan | RPM | Burst |
|------|-----|-------|
| free | 10 | 20 |
| pro | 60 | 120 |
| team | 120 | 240 |
| enterprise | 500 | 1000 |

---

## Auth Routes — `/api/v1/auth`

### POST /api/v1/auth/register
**Auth**: None | **Rate limit**: None (P0 — brute-force risk)

Request: `{ email: string, password: string(8-128), organization?: string, machineId?: string }`

Response 201: `{ data: { emailVerificationRequired: true, email: string, message: string } }`

Side effects: Creates `User`, creates `Credit` (CreditService.initializeUser), sends verification email (fire-and-forget).

Errors: `409 USER_EXISTS`, `400 VALIDATION_ERROR`

---

### POST /api/v1/auth/verify-email
**Auth**: None | **Rate limit**: None | **Validation**: None (P1 — no Zod schema)

Request: `{ email: string, code: string(6 digits) }`

Response 200: `{ data: { accessToken, refreshToken, apiKey (plaintext, once only), user } }`

Side effects: Sets `emailVerified=true`, generates second API key.

Errors: `400 INVALID_CODE`, `400 CODE_EXPIRED`, `400 ALREADY_VERIFIED`

---

### POST /api/v1/auth/login
**Auth**: None | **Rate limit**: None (P0 — brute-force risk)

Request: `{ email: string, password: string(min 8), machineId?: string }`

Response 200: `{ data: { accessToken(15m), refreshToken(7d), user } }`

Errors: `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED`, `403 MACHINE_MISMATCH`, `403 MACHINE_ALREADY_REGISTERED`

---

### POST /api/v1/auth/refresh
**Auth**: None | Request: `{ refreshToken: string }`

Response 200: `{ data: { accessToken } }`

**P2 gap**: Does not check user `status` — disabled users can get new access tokens via refresh.

---

### GET /api/v1/auth/me
**Auth**: Required

Response 200: `{ data: { user } }` — password, apiKeys, apiKeyHashes excluded.

---

### PATCH /api/v1/auth/profile
**Auth**: Required | Request: `{ name: string(1-80) }`

---

### POST /api/v1/auth/change-password
**Auth**: Required | Request: `{ currentPassword: string, newPassword: string(min 8) }`

---

### POST /api/v1/auth/api-key
**Auth**: Required | Response: `{ data: { apiKey: plaintext_shown_once } }`

Note: New key appended to `apiKeyHashes`; old keys NOT revoked.

---

## Validate Routes — `/api/v1/validate`

Standard middleware chain on AI-consuming endpoints: `authenticate → abuseProtection → quotaCheck → creditCheck → validateRequest(schema)`

---

### POST /api/v1/validate/discover
**Auth**: NONE — P0 VULNERABILITY | **Rate limit**: None

Request: `{ workspaceRoot: string, includePattern?: string, maxFiles?: integer(1-10000) }`

Response 200: `{ data: { fileCount, totalLines, totalSizeBytes, estimatedCost, files[], languages{} } }`

**Risk**: Unauthenticated filesystem enumeration. `workspaceRoot` resolves to arbitrary server paths.

---

### POST /api/v1/validate/sync
**Auth**: Full chain | Request: `ValidationRequestSchema`

ValidationRequest schema: `{ content: string, fileName?: string, language?: string, fileType?: 'code'|'text'|'design', preferences?: { severityThreshold, includeSuggestions, maxIssues } }`

Response 200: `{ data: { issues[], summary, stats: { totalTokensUsed, latencyMs } } }`

**P1 gap**: Infinite polling loop inside HTTP handler — no request timeout.

---

### POST /api/v1/validate/stream
**Auth**: Full chain

Response: SSE stream. Events: thinking status, `complete` with issues array.

**Note**: Fake streaming — full response computed first, dripped at 50ms/char.

---

### POST /api/v1/validate/async
**Auth**: Full chain

Response 202: `{ data: { jobId, status: 'queued', estimatedTime: 5000 } }`

---

### GET /api/v1/validate/result/:jobId
**Auth**: `authenticate` only

Response 200: `{ data: { jobId, status: 'queued'|'active'|'completed'|'failed', result } }`

Errors: `404 JOB_NOT_FOUND`, `403 ACCESS_DENIED`

---

### POST /api/v1/validate/batch
**Auth**: Full chain

Request: `{ files: [{ fileName, content, fileType?, language? }], preferences? }` — max 100 files.

Response 202: `{ data: { batchId, jobIds[], fileCount } }`

**P1**: Iterates files sequentially adding jobs — N+1 queue write pattern.

---

### POST /api/v1/validate/scoped-sync
**Auth**: Full chain

Request: `{ scope: { mode: 'git-changed'|'files', files?: string[], includeRelated?: boolean, maxDepth?: integer, maxFiles?: integer(max 25) }, preferences? }`

Response 200: `{ data: { files: [{ fileName, issues[], summary, stats }], meta } }`

**Note**: Uses `Promise.all()` — N files = N parallel AI calls simultaneously.

---

### POST /api/v1/validate/stream-session
**Auth**: Full chain

Request: `{ workspaceRoot: string, filePaths: string[], options?: { maxConcurrency, batchSize, enablePrioritization, cacheValidations, stopOnError } }`

Response 200: `{ data: { sessionId, fileCount, estimatedCost, estimatedTimeSeconds, streamUrl } }`

---

### GET /api/v1/validate/stream/:sessionId
**Auth**: `authenticate`

Response: SSE stream. Events: `connected`, `ping`, per-file results, `stream-complete`, `stream-error`.

---

### GET /api/v1/validate/stream/:sessionId/status
**Auth**: NONE — P0 VULNERABILITY

Response 200: `{ data: { progress, results: [last 10] } }`

---

### DELETE /api/v1/validate/stream/:sessionId
**Auth**: NONE — P0 VULNERABILITY

Response 200: `{ data: { cancelled: boolean } }`

---

### POST /api/v1/validate/stream-session-files
**Auth**: Full chain

Request: `{ files: [{ path, relativePath, content, language }], options? }`

Response 200: same shape as stream-session.

---

### POST /api/v1/validate/code | text | design
**Auth**: Full chain. Aliases of sync with preset `fileType`. Same request/response as `/sync`.

---

## Usage Routes — `/api/v1/usage`

All require `authenticate`.

| Endpoint | Response |
|----------|---------|
| `GET /` | `{ plan, usage: { total, ai, currentRateLimit }, quota, resetDate, rateLimits }` |
| `GET /history?days=30` | `{ history: [{ date, total, linesReviewed, cacheHits, avgLatency, errors }] }` |
| `GET /stats` | `{ totalValidations, successRate, avgLatency, topLanguages, severityDistribution }` |
| `GET /credits` | `{ balance (display), rawBalance (tokens), planType, totalUsed, validationsThisMonth }` |

---

## Admin Routes — `/api/v1/admin`

All require `authenticate + requireAdmin` (router-level).

| Method | Path | Description |
|--------|------|------------|
| GET | `/stats` | Platform-wide counts (users, validations, revenue) |
| GET | `/validations/recent` | Last N validations across all users |
| GET | `/validations/:id` | Single validation detail |
| GET | `/analytics/usage` | Aggregated usage analytics |
| GET | `/users` | User list with pagination |
| PATCH | `/users/:id/plan` | Set user plan (body: `{ plan }`) |
| DELETE | `/users/:id` | Delete user (hard delete — no soft-delete: P1) |
| PATCH | `/users/:id/role` | Set user role (body: `{ role }`) |

---

## Plan Routes — `/api/v1/plan`

All require `authenticate` except IPN.

| Method | Path | Auth | Description |
|--------|------|------|------------|
| GET | `/` | Yes | Get plan limits for current user's plan |
| POST | `/upgrade` | Yes | Initiate PesaPal payment for plan upgrade |
| GET | `/ipn` | **NONE** | PesaPal IPN callback (P0 security issue) |
| GET | `/verify/:orderTrackingId` | Yes | Poll payment confirmation status |
| POST | `/downgrade` | Yes | Self-downgrade to free plan |

---

## Model Providers — `/api/v1/model-providers`

All require `authenticate`.

| Method | Path | Description |
|--------|------|------------|
| GET | `/` | List user's BYOK providers — **returns plaintext apiKey (P0)** |
| POST | `/` | Add new provider (body includes plaintext apiKey) |
| PATCH | `/:id` | Update provider |
| DELETE | `/:id` | Remove provider |
| POST | `/:id/test` | Test provider connection |

---

## Health Routes

| Method | Path | Auth | Response |
|--------|------|------|---------|
| GET | `/health` | None | `{ status, uptime, timestamp }` (server root) |
| GET | `/api/v1/health` | None | `{ status, database, aiProviders: { claude: boolean, openai: boolean } }` |

**Note**: `/api/v1/health` discloses which AI keys are configured.

---

## Autofix Routes — `/api/v1/autofix`

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| POST | `/` | Yes | Start autofix task — P0 security: `workspaceRoot` not sandboxed |
| GET | `/:taskId/status` | Unconfirmed | Router has no router-level auth — P0 risk |
| GET | `/:taskId/diff` | Unconfirmed | Same risk |
| POST | `/:taskId/accept` | Unconfirmed | Same risk |
| POST | `/:taskId/reject` | Unconfirmed | Same risk |

---

## GitHub PR Review — `/api/github-pr`

Only mounted when GitHub App env vars are set. Accepts `pull_request` webhook events. HMAC-verified (when `GITHUB_WEBHOOK_SKIP_VERIFY` not set).

---

## WebSocket Events

Server: Socket.IO on same HTTP server as API.

Authentication: JWT or API key (NOTE: API key auth accepts any string — P0 bypass).

| Event | Direction | Description |
|-------|-----------|------------|
| `subscribe:validation` | Client → Server | Subscribe to job progress for `jobId` |
| `validation:progress` | Server → Client | Progress update for subscribed job |
| `validation:complete` | Server → Client | Final result |
| `validation:error` | Server → Client | Error on job |
