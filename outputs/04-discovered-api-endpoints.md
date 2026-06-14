# Discovered API Endpoints — AI Validator

> **Filled by**: Phase 4 of the reverse scan
> **Source**: Every route file in apps/api/src/routes/, integrations
> **Purpose**: Complete endpoint inventory with access control, validation, and side effects

---

## Auth Routes — `/api/v1/auth`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /register | Public | Zod (registerSchema) | Create account, send verification email | User created, Credit initialized, API key generated, verification email sent |
| POST | /verify-email | Public | None (manual check) | Verify email with 6-digit code | User.emailVerified=true, JWT issued, new API key generated |
| POST | /resend-verification | Public | None | Resend verification code | New code generated and emailed |
| POST | /login | Public | Zod (LoginRequestSchema) | Email+password login | JWT + refresh token issued, machine binding |
| POST | /refresh | Public | Zod (RefreshTokenSchema) | Refresh access token | New access token issued |
| GET | /me | authenticate | None | Get current user | DB read (User.findById) |
| PATCH | /profile | authenticate | Zod (updateProfileSchema) | Update display name | User.name updated |
| POST | /change-password | authenticate | Zod (changePasswordSchema) | Change password | Password rehashed via pre-save hook |
| GET | /preferences | authenticate | None | Get user preferences | DB read |
| PATCH | /preferences/notifications | authenticate | Zod (updateNotificationPrefsSchema) | Update notification prefs | Preferences merged |
| POST | /bind-machine | authenticate | None | Bind extension machine to account | Machine hash stored |
| POST | /api-key | authenticate | None | Generate new API key | New key hashed and stored |

---

## Validation Routes — `/api/v1/validate`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /discover | authenticate | Zod (discoverySchema) | Discover files in workspace | File system scan (read-only) |
| POST | /stream | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (streamingSchema) | Streaming validation via SSE | AI call, credit deduction, SSE response |
| POST | /sync | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (ValidationRequestSchema) | Sync validation with poll | Job queued, polled until completion, credits deducted |
| POST | /scoped-sync | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (scopedSyncSchema) | Validate git-changed or specified files | git status read, file reads, AI calls, credit deductions |
| POST | /async | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (ValidationRequestSchema) | Queue async validation | Job queued via Agenda |
| GET | /result/:jobId | authenticate | None | Poll async validation result | Job status read from Agenda |
| POST | /batch | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (batchValidationSchema) | Batch validate up to 100 files | Multiple jobs queued |
| POST | /code | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (ValidationRequestSchema) | Code-specific validation | AI call with CODE validator type |
| POST | /text | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (ValidationRequestSchema) | Text-specific validation | AI call with TEXT validator type |
| POST | /design | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (ValidationRequestSchema) | Design-specific validation | AI call with DESIGN validator type |
| POST | /stream-session | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (streamSessionSchema) | Create streaming validation session | File discovery, session created |
| GET | /stream/:sessionId | authenticate | None | SSE streaming validation | Stream of validation events |
| GET | /stream/:sessionId/status | **NONE** ⚠️ | None | Poll stream session status | Session status read |
| DELETE | /stream/:sessionId | **NONE** ⚠️ | None | Cancel stream session | Session cancelled |
| POST | /stream-session-files | authenticate + abuseProtection + quotaCheck + creditCheck | Zod (streamSessionFilesSchema) | Create session with file contents | Session created with provided content |

---

## Feedback Routes — `/api/v1/feedback`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /report | authenticate | Zod (reportSchema) | Report bug/feature to admin | Email sent via Nodemailer |
| POST | / | authenticate | Zod (feedbackSchema) | Submit validation feedback | Upsert Feedback record |
| GET | /:issueId | authenticate | None | Get feedback for issue | DB read |
| GET | / | authenticate | None | Get user's feedback history | DB read with pagination |
| GET | /stats/summary | authenticate | None | Get feedback aggregation | MongoDB aggregation |

---

## Usage Routes — `/api/v1/usage`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| GET | / | authenticate | None | Get current usage + quota | DB queries |
| GET | /history | authenticate | None | Get aggregate usage history | MongoDB aggregation |
| GET | /stats | authenticate | None | Get validation statistics | Multiple aggregations |
| GET | /credits | authenticate | None | Get credit balance | DB read |

---

## Plan Routes — `/api/v1/plan`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| GET | /list | Public | None | List available plans | None (returns config) |
| GET | /me | authenticate | None | Get current plan details | DB read (credit info) |
| POST | /upgrade | authenticate | None | Initiate plan upgrade | PesaPal checkout, PendingPayment created |
| GET | /ipn | Public | None | PesaPal IPN callback | Plan upgraded on COMPLETED status |
| GET | /verify/:orderTrackingId | authenticate | None | Verify payment status | PesaPal status check, plan upgrade if completed |
| GET | /invoices | authenticate | None | List payment invoices | DB read |

---

## Model Provider Routes — `/api/v1/model-providers`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /models | authenticate | Zod (ListModelsSchema) | List available models for provider | External API call to provider |
| POST | /test | authenticate | Zod (TestSchema) | Test API key + model | Provider API call (charged) |
| POST | /test-debug | authenticate | None | Debug Anthropic connection | Raw response returned |
| GET | / | authenticate | None | List user's providers | DB read |
| POST | / | authenticate | Zod (ProviderSchema) | Add model provider (BYOK) | API key STORED PLAINTEXT ⚠️ |
| PATCH | /:id | authenticate | Zod (ProviderSchema.partial()) | Update provider | API key updated in DB |
| DELETE | /:id | authenticate | None | Remove provider | Hard delete |

---

## Admin Routes — `/api/v1/admin`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| GET | /stats | authenticate + requireAdmin | None | Dashboard statistics | Multiple aggregations |
| GET | /validations/recent | authenticate + requireAdmin | None | Recent validations | Paginated query |
| GET | /validations/:id | authenticate + requireAdmin | None | Validation details | Includes issues |
| GET | /analytics/usage | authenticate + requireAdmin | None | Daily usage analytics | MongoDB aggregation |
| GET | /users | authenticate + requireAdmin | None | List all users | Cross-collection query |
| PATCH | /users/:id/plan | authenticate + requireAdmin | None | Change user plan | Plan change + credit reset |
| DELETE | /users/:id | authenticate + requireAdmin | None | Hard-delete user ⚠️ | User + Credits + ModelProviders deleted |
| PATCH | /users/:id/role | authenticate + requireAdmin | None | Change user role | Role updated |

---

## Agent Routes — `/api/v1/agent`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /plan | authenticate | None | Route CLI chat request to validation | AI call to platform LLM |

---

## Autofix Routes — `/api/v1/autofix`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | / | authenticate | None | Start Cline autofix task | Cline controller initialized, file edited |
| GET | /:taskId/status | authenticate | None | Check autofix task status | Cline state read |
| GET | /:taskId/diff | authenticate | None | Get file diff | File read + diff generation |
| GET | /:taskId/snapshot | authenticate | None | Get original file snapshot | Snapshot read from memory |
| POST | /:taskId/accept | authenticate | None | Accept autofix changes | Snapshot cleared |
| POST | /:taskId/reject | authenticate | None | Reject autofix changes | Original file restored from snapshot |

---

## GitHub PR Review Routes — `/api/github-pr`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| POST | /webhook | **NONE** ⚠️ (HMAC-verified) | None | GitHub PR webhook | PR review queued |
| GET | /health | **NONE** | None | Health + queue status | None |

---

## Other Routes — `/api/v1`

| Method | Path | Auth | Validation | Purpose | Side Effects |
|---|---|---|---|---|---|
| GET | /health | Public | None | Server health | Optional DB connection attempt |
| GET | / | Public | None | API documentation | Returns endpoint listing |

---

## API Endpoint Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | API-001 | validate.ts:1047 | GET /stream/:sessionId/status has NO authentication | Add authenticate middleware |
| P0 | API-001 | validate.ts:1150 | DELETE /stream/:sessionId has NO authentication | Add authenticate middleware |
| P1 | API-003 | modelProviders.ts:250-268 | POST /model-providers accepts plaintext API key from request body and stores it | Encrypt before storage; accept only at creation time |
| P1 | API-004 | validate.ts:762 | Batch validation uses Date.now() + Math.random() for batchId — predictable | Use crypto.randomUUID() |
| P1 | API-005 | validate.ts:455-488 | Sync validation busy-polls every 200ms — no timeout, can hang indefinitely | Add max polling timeout (e.g., 5 minutes) |
| P1 | API-006 | plan.ts:146 | PesaPal redirect URL hardcodes `https://pay.pesapal.com/iframe/...` with unvalidated orderTrackingId | Use server-side redirect, don't construct URL with user-facing params |
| P1 | API-009 | modelProviders.ts:212 | `/test-debug` returns raw API response headers + body to client ⚠️ | Strip sensitive headers before returning |
| P2 | API-010 | admin.ts | No pagination on admin/stats endpoint | Add date range filtering |
| P2 | API-011 | auth.ts:151 | On email verification, new API key is generated but old keys remain valid | No invalidation of pre-verification keys |
| P2 | API-012 | Multiple routes | Error responses are consistent (success:false, error:) but some use `error.message` while others use `error.Message` | Standardize error shape |
