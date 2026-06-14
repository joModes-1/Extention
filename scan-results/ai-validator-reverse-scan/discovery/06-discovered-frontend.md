# Phase 6 — Frontend Routes & Components Discovery

**Project:** AI Validator / Villa Code  
**Scan date:** 2026-06-12  
**Scope:** apps/dashboard (Next.js 14) + extensions/vscode (VSCode extension)

---

## 1. Dashboard Route Tree

### Public Routes (no auth required by middleware)

| URL | Component | Purpose |
|-----|-----------|---------|
| `/` | `app/page.tsx` | Marketing landing page — hero, features, CTA |
| `/login` | `app/login/page.tsx` | Login form (also handles email verification step) |
| `/signup` | `app/signup/page.tsx` | Registration form + email verification step |
| `/register` | `app/register/page.tsx` | Server component that 301-redirects to `/signup` with query params forwarded |
| `/login/success` | `app/login/success/page.tsx` | IDE OAuth callback handler — reads tokens from URL, deep-links to IDE |
| `/docs` | `app/docs/page.tsx` | Documentation hub |
| `/docs/getting-started` | `app/docs/getting-started/page.tsx` | Quick-start guide |
| `/docs/api-reference` | `app/docs/api-reference/page.tsx` | API reference docs |
| `/docs/vscode-extension` | `app/docs/vscode-extension/page.tsx` | VSCode extension docs |
| `/health` | `app/health/page.tsx` | System status page (public, no auth) |
| `/about` | `app/about/page.tsx` | About page |

### Protected Routes (cookie `accessToken` required)

| URL | Component | Purpose |
|-----|-----------|---------|
| `/dashboard` | `app/dashboard/page.tsx` | Main dashboard — overview, credit bar, activity heatmap |
| `/profile` | `app/profile/page.tsx` | Edit name + change password |
| `/settings` | `app/settings/page.tsx` | Notification preferences + webhook URL |
| `/usage` | `app/usage/page.tsx` | Plan management + plan upgrade via PesaPal |
| `/billing` | `app/(dashboard)/billing/page.tsx` | Invoice history |
| `/model-providers` | `app/model-providers/page.tsx` | BYOK API key management |
| `/notifications` | `app/notifications/page.tsx` | Stub — "Coming soon" |
| `/payment-callback` | `app/payment-callback/page.tsx` | PesaPal payment verification polling page |
| `/report-issue` | `app/report-issue/page.tsx` | Standalone issue/feedback form |

### Admin Routes (cookie `accessToken` + `role === 'admin'` required)

| URL | Component | Purpose |
|-----|-----------|---------|
| `/admin` | `app/admin/page.tsx` | System stats, recent validations table, full user management |

---

## 2. Middleware — Path Protection Details

**File:** `apps/dashboard/src/middleware.ts`

### Bypass list (never checked)
`/`, `/login*`, `/signup*`, `/register*`, `/api*`, `/docs*`, `/health*`, `/about*`

Static assets are excluded by the matcher: `/((?!_next/static|_next/image|favicon.ico).*)`.

### Auth check (all other paths)
1. Reads `accessToken` cookie.
2. If missing → redirect to `/login?next=<pathname>`.
3. If present → passes through without verifying the JWT signature — **the token is not decoded or validated in middleware for non-admin routes**.

### Admin check (`/admin*`)
1. Reads `accessToken` (and optionally `refreshToken`).
2. Calls `GET /api/auth/me` (server-to-server with cookies forwarded).
3. If the fetch fails or returns non-2xx → redirect to `/dashboard`.
4. Parses `data.data.user || data.data` for `role`.
5. If `role !== 'admin'` → redirect to `/dashboard`.
6. Propagates any `set-cookie` header from the auth endpoint back to the browser (token refresh).

### Failure modes
- Network error calling `/api/auth/me` silently redirects admins to `/dashboard` — a transient API hiccup locks out admins.
- Non-admin protected pages only check cookie existence, not JWT validity (expired tokens pass through middleware).

---

## 3. Pages — Data Fetching, Loading, Error, Empty States

### `/dashboard` (DashboardPage)

**Data fetched (client-side `useEffect`):**
- `GET /api/auth/me` — user info; on fail → redirects to `/login`
- `GET /api/v1/plan/me` — plan name / price label
- `GET /api/v1/usage/credits` — credit balance + total used (also polled every 30s + on tab visibility change)
- `GET /api/usage/history?days=266` — activity heatmap data

**Loading state:** No skeleton — plan/credits section renders `—` until data arrives.  
**Error state:** Auth failure redirects; other failures silently catch (`catch(() => {}`).  
**Empty state:** Activity heatmap renders empty grid (zero-level cells). Credit bar renders with 0%.  
**Report issue modal:** Inline form with type, title, description; POSTs to `/api/v1/feedback/report`. Has loading disable on submit button.

### `/billing` (BillingPage)

**Data fetched:**
- `GET /api/v1/plan/invoices`
- `GET /api/v1/plan/me`

**Loading state:** "Loading invoices..." text.  
**Error state:** Displays `error` string in red (raw API message shown directly to user — P1).  
**Empty state:** Emoji + "No invoices yet" message — handled.

### `/admin` (AdminPage)

**Data fetched:**
- `GET /api/v1/admin/stats`
- `GET /api/v1/admin/validations/recent?limit=20`
- `GET /api/v1/admin/users?limit=50`

**Actions available:**
- Change user plan: `PATCH /api/v1/admin/users/:id/plan`
- Change user role: `PATCH /api/v1/admin/users/:id/role`
- Delete single user: `DELETE /api/v1/admin/users/:id` (confirmation modal)
- Delete multiple users: parallel `DELETE` with checkbox multi-select

**Loading state:** "Loading admin data…" full-page text.  
**Error state:** `{error}` string rendered — raw API message displayed (P1).  
**Empty state:** Empty table rows — no "no data" message for validations or users.

### `/usage` (UsagePage)

**Data fetched:**
- `GET /api/v1/plan/me`
- `GET /api/v1/plan/list`
- `GET /api/v1/model-providers` — checks for BYOK

**Payment action:** `POST /api/v1/plan/upgrade` → redirects to `data.data.paymentUrl` (PesaPal).  
**Payment verification:** polls `GET /api/v1/plan/verify/:orderTrackingId` every 4s, max 15 attempts.  
**Loading state:** "Loading..." text block.  
**Error state:** `console.error('Failed to load plan info:', err)` — P2 console.log in production; UI falls through to "Could not load plan information."  
**Empty state:** "Could not load plan information" if `me` is null.

### `/profile` (ProfilePage)

**Data fetched:** `GET /api/auth/me`

**Forms:**
1. Name update: `PATCH /api/auth/profile` `{ name }` — save button disabled during load/save.
2. Password change: `POST /api/auth/change-password` `{ currentPassword, newPassword }` — client-side validates min-length 8 and match before submitting.

**Loading/saving state:** Buttons disabled with "Saving…"/"Updating…" text.

### `/settings` (SettingsPage)

**Data fetched:** `GET /api/auth/preferences`

**Form:** Email notifications toggle, in-app notifications toggle, webhook URL (with client-side URL format validation).  
**Saves to:** `PATCH /api/auth/preferences/notifications` `{ email, inApp, webhook }`

### `/model-providers` (ModelProvidersPage)

**Data fetched:** `GET /api/model-providers`

**Features:**
- Add / edit / delete BYOK provider keys (OpenAI, Anthropic, Google, Azure, OpenRouter, Custom)
- Fetch model list from provider: `POST /api/model-providers/models`
- Test model connection: `POST /api/model-providers/test`
- Auto-connect (test up to 10 models sequentially, auto-save first working): calls submit() internally
- API key masked in list view

**Validation:** Client-side checks for non-empty key, model, and base URL for custom/azure providers. Validates key+model against API before saving.  
**Note:** `STATIC_MODELS` for all providers is an empty array — model list entirely depends on "Fetch models" button.

### `/payment-callback` (PaymentCallbackPage)

**Source:** `?OrderTrackingId=` query param from PesaPal redirect.  
**Polls:** `GET /api/v1/plan/verify/:orderTrackingId` every 5s, max 12 attempts.  
**States:** verifying → success (auto-redirect to `/usage`) / failed / error.  
**Note:** Shows raw `data.data.rawStatus` from PesaPal to users (P1).

### `/health` (HealthPage)

**Data fetched:** `GET /api/health` (proxied to backend)  
**Displays:** Overall status, response time, uptime, per-service status (DB, queue, Claude AI).  
**Public page** — no auth required. All error/loading states handled.

### `/login/success` (LoginSuccessPage)

**Purpose:** OAuth callback landing. Reads `accessToken`, `refreshToken`, `email`, `userId` from URL query params and constructs a deep-link to the IDE (`vscode://`, `cursor://`, `windsurf://`, `antigravity://`, `vscode-insiders://`). Auto-redirects after 1.5s, with manual button fallback.

**CRITICAL — Tokens in URL:** Access token and refresh token are passed as plain URL query parameters to this page and then forwarded to the IDE deep-link URL. Tokens appear in browser history, server logs, and referrer headers. See Findings below.

---

## 4. Dashboard API Routes (Next.js Server-Side)

### Auth proxy routes

| Route | Method | Function |
|-------|--------|---------|
| `/api/auth/login` | POST | Proxies to `API_URL/api/v1/auth/login`; sets `accessToken` (1h) and `refreshToken` (30d) as `httpOnly; sameSite=lax` cookies |
| `/api/auth/register` | POST | Proxies to `API_URL/api/v1/auth/register`; same cookie logic; **has `console.log` of email + organization on every call (P2)** |
| `/api/auth/logout` | POST | Clears both cookies (maxAge=0) |
| `/api/auth/me` | GET | Reads `accessToken` cookie → calls `API_URL/api/v1/auth/me`; auto-refreshes on 401 |
| `/api/auth/refresh` | POST | Reads `refreshToken` cookie → calls refresh endpoint; updates `accessToken` cookie |
| `/api/auth/verify-email` | POST | Proxies email verification |
| `/api/auth/resend-verification` | POST | Proxies resend OTP |
| `/api/auth/preferences` | GET | Proxies user preferences fetch |
| `/api/auth/preferences/notifications` | PATCH | Proxies notification preference update |
| `/api/auth/profile` | PATCH | Proxies profile name update |
| `/api/auth/change-password` | POST | Proxies password change |

### Model provider routes

| Route | Method | Function |
|-------|--------|---------|
| `/api/model-providers` | GET, POST | List / create BYOK providers; auto-refreshes token on 401 |
| `/api/model-providers/models` | POST | Dynamic model discovery from provider |
| `/api/model-providers/test` | POST | Test API key + model connectivity |
| `/api/model-providers/:id` | PATCH, DELETE | Update / remove a provider |

### Catchall proxy

| Route | Methods | Function |
|-------|---------|---------|
| `/api/v1/[...path]` | GET, POST, PUT, PATCH, DELETE | Generic reverse proxy to `API_URL/api/v1/*`; requires `accessToken` cookie; auto-refreshes on 401; forwards `Authorization: Bearer` header |

### Health

| Route | Methods | Function |
|-------|---------|---------|
| `/api/health` | GET | Proxies to `API_URL/api/v1/health`; passes auth token if present |

### env-var note

Several routes fall back to `NEXT_PUBLIC_API_URL` if `API_URL` is missing. `NEXT_PUBLIC_API_URL` is a browser-exposed variable — this is a P1 risk if it resolves to a non-public internal URL in production or leaks to client bundles.

---

## 5. Dashboard Forms

### Login (`/login`)

| Field | Validation | Notes |
|-------|------------|-------|
| Email | `type=email`, `required` | Auto-filled from URL `?email=` param |
| Password | `required` | Auto-filled from `sessionStorage.prefill_password` then immediately cleared |

**Submit flow:** `POST /api/auth/login` → on 403 `EMAIL_NOT_VERIFIED` → switches to OTP step → `POST /api/auth/verify-email`. On success with `ide` + `redirect` params → redirect to `/login/success?...&accessToken=...&refreshToken=...` (tokens in URL — P0). Otherwise → `router.replace(nextPath)`.

**Double-submit protection:** Button disabled while `loading === true`. Correct.

**Auto-submit on signup redirect:** If `prefill_password` is in sessionStorage AND email in URL, the form auto-submits via `dispatchEvent`. This happens silently with no UI indication (P2 UX issue).

### Signup (`/signup`)

| Field | Validation | Notes |
|-------|------------|-------|
| Email | `type=email`, `required` | |
| Password | `minLength=8`, `required` | |
| Organization | optional | |

**Submit flow:** `POST /api/auth/register` → OTP step → `POST /api/auth/verify-email`. Duplicate email → redirects to login with prefilled email.

### Profile (`/profile`)

Two independent forms (no shared submit — correct separation):
1. Name: `PATCH /api/auth/profile`
2. Password change: `POST /api/auth/change-password` — client validates min-8, match

### Settings (`/settings`)

Checkboxes + webhook URL. URL validated client-side with `new URL()`. Save: `PATCH /api/auth/preferences/notifications`.

### Model Providers (`/model-providers`)

Add/edit form with provider select, name, API key (password input with show/hide), model select, optional base URL. Multiple validation steps: empty key check, base URL check for custom/azure, then pre-save test call to `/api/model-providers/test`.

### Report Issue (`/report-issue` and dashboard modal)

Type selector + title + description. `POST /api/v1/feedback/report`. Submit disabled when sending or fields empty.

---

## 6. Auth Flow — UX

### Login flow
1. User visits `/login` (or is redirected from protected page with `?next=`).
2. Submits email + password → `POST /api/auth/login`.
3. If `EMAIL_NOT_VERIFIED` → OTP entry step shown inline.
4. If `MACHINE_MISMATCH` → error shown (account locked to different device).
5. On success: cookies set server-side (httpOnly). Client redirected to `nextPath` or IDE deep-link.

### IDE OAuth flow (for VSCode extension)
1. Extension opens `{dashboardUrl}/login?ide={protocol}&redirect={uri}&machineId={id}`.
2. After login success → redirect to `/login/success?ide=...&redirect=...&accessToken=...&refreshToken=...&email=...&userId=...`.
3. Page constructs IDE deep-link URL with tokens in query string.
4. Browser navigates to `vscode://ai-validator.villa-code/login?accessToken=...&refreshToken=...`.
5. Extension URI handler receives tokens, validates JWT structure (not signature), stores in `context.secrets`.
6. Extension calls `POST /api/v1/auth/bind-machine` to bind `vscode.env.machineId`.

### Logout flow
- `POST /api/auth/logout` clears cookies server-side.
- Navigation component calls logout, sets `user = null`, redirects to `/`.

### Register flow
1. `/register` → server-side redirect to `/signup`.
2. `/signup` → register → OTP verify → login cookies set → redirect to dashboard or IDE success page.

---

## 7. Admin Section

**Single page: `/admin`**

Middleware verifies `role === 'admin'` via `/api/auth/me` before serving.

**Stats panel:**
- totalValidations, todayValidations, activeUsers (24h), cacheHitRate, avgLatency, errorRate

**Recent Validations table (last 20):**
- fileName, language, status, issueCount, cacheHit, latencyMs, createdAt

**User management table (first 50 users):**
- email, plan (editable select: free/pro/team/enterprise), role, credits, validations/month, BYOK flag
- Actions per row: Set plan, Make admin / Revoke admin, Delete (with confirmation modal)
- Bulk delete via checkboxes (confirm dialog via `window.confirm`)

**Actions route to:**
- `PATCH /api/v1/admin/users/:id/plan`
- `PATCH /api/v1/admin/users/:id/role`
- `DELETE /api/v1/admin/users/:id`

---

## 8. Payment / Subscription UI

**Plan selection** (`/usage`):
- Plans fetched from `GET /api/v1/plan/list` — dynamic from backend.
- Plans display: name, price, description, feature bullets, CTA button.
- CTA types: `current` (disabled), `upgrade` (triggers PesaPal), `contact` (shows email message).
- No client-side price hardcoding.

**Upgrade flow:**
1. Click upgrade → `POST /api/v1/plan/upgrade` `{ plan, firstName: '', lastName: '', phone: '' }` — firstName/lastName/phone are empty strings (incomplete form — P1).
2. On success, redirect to `data.data.paymentUrl` (PesaPal hosted checkout).
3. PesaPal redirects back to `/payment-callback?OrderTrackingId=...`.
4. Page polls `GET /api/v1/plan/verify/:orderTrackingId` every 5s (max 60s).
5. On `completed` → redirects to `/usage`. On `failed` → error shown.

**Payment provider:** PesaPal (Kenyan payment gateway). Support email: `support@afya.ai`.

**Billing history** (`/billing`):
- Invoice list with invoiceNumber, orderTrackingId (truncated mono), plan, date, amount (formatted with `Intl.NumberFormat`), paid/pending badge.
- Currency from invoice object — not hardcoded.

---

## 9. VSCode Extension — Complete Feature List

**Extension ID:** `ai-validator.villa-code`  
**Entry point:** `extensions/vscode/src/extension.ts`

### Core validation features
1. **Validate File** (`aiValidator.validateFile`) — validate the active open file; uses incremental (diff-aware) validation via `ClineIncrementalValidator` when available, falls back to full-file validation.
2. **Validate Selection** (`aiValidator.validateSelection`) — validate only selected text; sends selection line range to API.
3. **Validate Workspace** (`aiValidator.validateWorkspace`) — two-phase: (1) local file discovery + cost estimation, (2) confirm dialog, (3) SSE-streamed multi-file validation with real-time diagnostic updates. Supports BYOK local-only path.
4. **Validate Custom Files** (`aiValidator.validateCustomFiles`) — accept comma-separated paths; batch validates via `validateMultiFile`.
5. **Auto-validate on save** — triggered by `onDidSaveTextDocument` when `aiValidator.autoValidate` is enabled.

### Auth commands
6. **Login** (`aiValidator.login`) — checks if already logged in; otherwise opens browser to dashboard `/login?ide=...&redirect=...&machineId=...`.
7. **Logout** (`aiValidator.logout`) — clears tokens from SecretStorage, clears BYOK key, resets status bar.
8. **Signup** (`aiValidator.signup`) — opens browser to dashboard `/signup?ide=...&redirect=...&machineId=...`.
9. **Refresh Auth** (`aiValidator.refreshAuth`) — re-checks auth state; if unauthenticated, opens browser login.

### Configuration commands
10. **Configure** (`aiValidator.configure`) — QuickPick menu for: Set API Key (stored in SecretStorage), Privacy Mode (local-only / third-party-allowed / enterprise), Auto Validate toggle.
11. **Open API Key Page** (`aiValidator.openApiKeyPage`) — opens browser to dashboard `/model-providers`.

### Memory / Timeline commands
12. **Timeline** (`aiValidator.memory.timeline`) — shows QuickPick of last 20 validation events for current file; options to view diff or restore snapshot.
13. **Restore** (`aiValidator.memory.restore`) — QuickPick to select and restore a previous snapshot.
14. **Stats** (`aiValidator.memory.stats`) — shows notification: validations, snapshots, files tracked.

### Other commands
15. **Open Panel** (`aiValidator.openPanel`) — show sidebar.
16. **Debug Panel** (`aiValidator.debugPanel`) — send fake issues to sidebar for UI testing.
17. **Send Feedback** (`aiValidator.sendFeedback`) — sends issue accept/reject feedback.
18. **Suppress Rule** (`aiValidator.suppressRule`) — adds ruleId to `aiValidator.suppressedRules` array in global settings.

---

## 10. Extension Commands — Names and Handlers

| Command ID | Title | Handler |
|------------|-------|---------|
| `aiValidator.validateSelection` | Validate Selection | `validateSelection()` |
| `aiValidator.validateFile` | Validate File | `validateFile()` |
| `aiValidator.validateWorkspace` | Validate Workspace | `validateWorkspace()` |
| `aiValidator.validateCustomFiles` | Validate Custom Files | `validateCustomFiles(filePaths)` |
| `aiValidator.openPanel` | Open Validation Panel | `sidebarProvider?.show()` |
| `aiValidator.debugPanel` | Debug Panel | sends fake ValidationResult to sidebar |
| `aiValidator.refreshAuth` | Refresh Auth | `refreshAuthStatus()` |
| `aiValidator.login` | Login | opens browser or shows authenticated info |
| `aiValidator.logout` | Logout | `authManager.logout()` |
| `aiValidator.signup` | Sign Up | opens browser to `/signup` |
| `aiValidator.openApiKeyPage` | Open API Key Page | opens browser to `/model-providers` |
| `aiValidator.configure` | Configure | QuickPick config menu |
| `aiValidator.sendFeedback` | Send Feedback | `validationClient.sendFeedback(feedback)` |
| `aiValidator.suppressRule` | Suppress Rule | updates `suppressedRules` config array |
| `aiValidator.memory.timeline` | Memory Timeline | QuickPick of validation history |
| `aiValidator.memory.restore` | Restore Snapshot | QuickPick snapshot restore |
| `aiValidator.memory.stats` | Memory Stats | notification with counts |

**No keybindings** are declared directly in extension.ts; any keyboard shortcuts come from `package.json` contributes.keybindings (not read in this scan).

---

## 11. Extension Auth — Token Storage

**Storage mechanism:** `vscode.ExtensionContext.secrets` (VS Code SecretStorage — OS keychain / Windows Credential Manager / libsecret). Tokens are never stored in `settings.json` or workspace state.

**Keys stored:**
- `aiValidator.accessToken` — JWT access token (1h expiry)
- `aiValidator.refreshToken` — refresh token (30d expiry)
- `aiValidator.apiKey` — backend API key (migrated from settings on first run)
- `aiValidator.byokApiKey` — BYOK provider API key (migrated from settings on first run)

**SecretsManager** (`src/auth/SecretsManager.ts`):
- Singleton module with in-memory cache for synchronous reads.
- One-time migration: copies any legacy values from `settings.json` fields into SecretStorage, then clears the settings entries.
- Emits `onDidChangeSecret` event so `ValidationClient` can pick up key changes without restart.

**AuthManager** (`src/auth/AuthManager.ts`):
- Decodes JWT client-side (base64url decode only — no signature verification; SECURITY NOTICE is documented in code).
- Refreshes proactively when `exp - now < 5 minutes`.
- Uses a `refreshWithLock()` mutex to prevent concurrent refresh calls.
- Only triggers logout on HTTP 401 from refresh endpoint. Network errors / 5xx are treated as transient.
- `forceLogoutOnce()` ensures only one logout notification even when multiple concurrent requests all fail.
- 5-minute refresh timer with exponential error handling.

---

## 12. Extension API Client

**Client:** `ValidationClient` (`src/client/ValidationClient.ts`)  
**Transport:** axios instance with `baseURL = apiUrl/api/v1`; no timeout (`timeout: 0`).

**Endpoints called:**

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/v1/auth/login` | POST | Direct login (inline InputBox flow — secondary path) |
| `/api/v1/auth/refresh` | POST | Token refresh |
| `/api/v1/auth/me` | GET | Check auth / get user info |
| `/api/v1/auth/bind-machine` | POST | Bind `vscode.env.machineId` on login |
| `/api/v1/validate/sync` | POST | Single-file validation |
| `/api/v1/validate/batch` | POST | Multi-file validation |
| `/api/v1/validate/workspace/discover/local` | (local) | Client-side file discovery |
| `/api/v1/validate/workspace/stream/create` | POST | Create SSE stream session |
| `/api/v1/validate/workspace/stream/:id/cancel` | POST | Cancel stream |
| `/api/v1/usage/credits` | GET | Credit balance check |
| `/api/v1/validate/feedback` | POST | Accept/reject feedback |

**Error handling:**
- axios interceptor handles 401 → `authManager.refreshWithLock()` → retry once.
- BYOK (local AI client) path bypasses all API calls entirely for workspace validation.
- Fallback URL: if `ECONNREFUSED`/`ENOTFOUND`/5xx on primary, switches to `https://extention-4ky7.onrender.com` (the same as primary default — effectively no-op as separate fallback).
- Health check timer: periodically tries to switch back to primary after falling back.

**Hardcoded URL:** `https://extention-4ky7.onrender.com` is the hardcoded default in `ValidationClient.ts:133` and `ensureInitialized:281` (P1).

---

## 13. Webview Panel

**File:** `src/panel/ValidationPanel.ts`  
**Type:** `vscode.window.createWebviewPanel` (secondary column, `enableScripts: true`, `retainContextWhenHidden: true`).

**Messages from extension → webview:**
- `updateTokenBalance` — pass credit balance
- Validation result (via `postMessage` after `ready` handshake)

**Messages from webview → extension:**
- `ready` — webview loaded, triggers flush of pending result
- `copyIssueToClipboard` — copies formatted issue prompt to clipboard
- `copyAllIssuesToClipboard` — copies all issues for a file
- `gotoIssue` — jumps editor cursor to issue location

**Data shown:** Validation results (issues list), token balance. The primary UI lives in the `SidebarViewProvider` (`src/ui/SidebarViewProvider.ts`), not the panel — the panel appears to be secondary/legacy; `ValidationPanel.show()` is only called via `aiValidator.openPanel`.

---

## 14. Diagnostics

**Manager:** `DiagnosticsManager` (`src/diagnostics/DiagnosticsManager.ts`)  
**Collection name:** `'aiValidator'` (appears under "Problems" panel)

**Severity mapping:**

| API severity | VS Code severity |
|-------------|-----------------|
| `critical` | Error (red squiggle) |
| `major` | Warning (yellow squiggle) |
| `minor` | Information (blue squiggle) |
| `info` | Hint (no squiggle by default) |
| (default) | Hint |

**Coordinate conversion:** API emits 1-based line/column; converted to 0-based for VS Code `Range`. Clamps NaN/undefined to 1 before converting.

**Source label:** `"AI Validator (${issue.source})"` — visible in Problems panel.

**Code field:** `issue.ruleId || issue.id` — enables grouping by rule.

**Confidence display:** If `issue.confidence < 0.7`, appends `(confidence: X%)` to the message.

**Security tag:** Issues with `tags.includes('security')` get `DiagnosticTag.Unnecessary` — incorrect tag choice (Unnecessary is for dead code highlighting, not security). Should be no tag or a custom decoration.

---

## 15. Quick Fix Providers

**File:** `src/quickFix/quickFixProvider.ts`  
**Class:** `QuickFixProvider` implements `vscode.CodeActionProvider`

**Code action kinds offered:**
- `QuickFix` — individual fix for each diagnostic
- `RefactorRewrite` — (declared in `providedCodeActionKinds` but no actions use it)

**Actions offered per diagnostic (when `issue.fix` present):**

1. **Apply Fix** — `WorkspaceEdit.replace()` with `fix.newText` at `fix.range`.
2. **Preview Fix** — command `aiValidator.previewFix` (shows diff without applying).
3. **Accept Fix** — same edit as apply, plus fires `aiValidator.acceptFix`.
4. **Reject Fix** — command `aiValidator.rejectFix` (removes from pending, no edit).
5. **Fix All (N issues)** — batch `WorkspaceEdit` for all non-overlapping fixes in the file; sorted reverse-order to avoid position shifts.

**Note:** `QuickFixProvider` is **not registered in `activate()`** — the comment in extension.ts line 1469 says "No fix/auto-fix providers are registered (read-only validation mode)." The class exists in the codebase but is dead code. The auto-fix feature is described as provided via `ClineIncrementalValidator` and the Cline AI flow instead.

**Additional providers (not registered in activate):**
- `CodeActionProvider.ts` — generic code action provider
- `FixCodeActionProvider.ts` — fix-specific code actions
- `FixCodeLensProvider.ts` — CodeLens for fixes
- `HoverProvider.ts` — hover cards with issue detail
- `InlineCodeLensProvider.ts` — inline lens items
- `InlineDiffProvider.ts` — inline diff display

All provider files exist but none appear to be registered in the active `activate()` function.

---

## Findings

### ### [P0] — Tokens Passed in URL on IDE OAuth Callback

**File:** `apps/dashboard/src/app/login/success/page.tsx:22-27`, `apps/dashboard/src/app/login/page.tsx:86`, `apps/dashboard/src/app/signup/page.tsx:75`  
**Category:** Security  
**Finding:** On successful IDE OAuth login, `accessToken` and `refreshToken` are appended as plain URL query parameters to `/login/success?...&accessToken=JWT&refreshToken=JWT`. These tokens appear in browser history, server access logs, and any HTTP `Referer` headers sent by subsequent requests. The final IDE deep-link `vscode://...?accessToken=JWT&refreshToken=JWT` is also assembled from these URL params.  
**Impact:** Any token logged in server access logs, CDN logs, or captured in browser history can be replayed to fully authenticate as the victim user.  
**Fix:** Use a short-lived opaque code (PKCE-style) or store tokens in `sessionStorage` after a POST to an intermediate endpoint, then have the page read from storage rather than the URL. At minimum, replace `window.location.assign` with a `POST` to a route that sets the cookie and returns a redirect without tokens in the URL.

---

### ### [P0] — Non-Admin Protected Pages Have No Server-Side Auth Check

**File:** `apps/dashboard/src/middleware.ts:10-16`  
**Category:** Security  
**Finding:** For all non-`/admin` protected routes (e.g. `/dashboard`, `/profile`, `/settings`, `/usage`, `/billing`, `/model-providers`), middleware only checks that the `accessToken` cookie **exists** — it does not decode the JWT or verify its expiry. An expired but present token passes through. Each page then re-fetches user data client-side (e.g. `fetch('/api/auth/me')`), so real access is eventually enforced, but server-rendered HTML may partially render before the client-side check fires.  
**Impact:** Expired session tokens still bypass the redirect-to-login guard, causing protected page HTML to be partially served before the client redirect. Additionally, any route that doesn't call `/api/auth/me` client-side (e.g. `/notifications`) has zero runtime auth enforcement.  
**Fix:** In middleware, decode the JWT (without verifying signature — acceptable for redirect purposes) and check `payload.exp > Date.now()/1000`. Alternatively, add a lightweight `/api/auth/verify` route and call it from middleware.

---

### ### [P0] — `NEXT_PUBLIC_API_URL` Used as Fallback for Server-Side Backend URL

**File:** `apps/dashboard/src/app/api/auth/login/route.ts:3`, `apps/dashboard/src/app/api/v1/[...path]/route.ts:4`, and five other route files  
**Category:** Security  
**Finding:** Server-side route handlers fall back to `process.env.NEXT_PUBLIC_API_URL` when `API_URL` is unset. `NEXT_PUBLIC_*` variables are embedded into the client-side JavaScript bundle by Next.js. This means the internal API URL is exposed in every page's source code / JS bundle, and any `NEXT_PUBLIC_` value set for the frontend will also be used for server-to-server calls.  
**Impact:** If `API_URL` is not set in production and `NEXT_PUBLIC_API_URL` is, the backend URL leaks to the public client bundle. Server-side proxy calls may also route through the wrong URL in edge cases.  
**Fix:** Use only `process.env.API_URL` (no `NEXT_PUBLIC_` prefix) for all server-side route handlers. Set `API_URL` explicitly in all deployment environments.

---

### ### [P1] — Hardcoded Production API URL in Extension Source

**File:** `extensions/vscode/src/client/ValidationClient.ts:133`, `extensions/vscode/src/extension.ts:146,281`  
**Category:** Architecture  
**Finding:** The string `'https://extention-4ky7.onrender.com'` is hardcoded as the default API URL in three places in the extension source. `fallbackUrl` is also set to the same Render URL, making the fallback identical to the primary — effectively no fallback.  
**Impact:** Changing the production API host requires a new extension release. Any downtime of that specific Render URL breaks all users who haven't overridden `aiValidator.apiUrl` in settings.  
**Fix:** Reference a configuration key with a compile-time constant from `package.json` `contributes.configuration` default. Remove the fallback that points to the same host as primary.

---

### ### [P1] — Raw API Error Messages Displayed to End Users

**File:** `apps/dashboard/src/app/(dashboard)/billing/page.tsx:71`, `apps/dashboard/src/app/admin/page.tsx:79`, `apps/dashboard/src/app/payment-callback/page.tsx:49`  
**Category:** Security  
**Finding:** Error messages from API responses (e.g. `inv.error?.message`, `error` state strings, `data?.data?.rawStatus`) are rendered directly in the UI without sanitization or user-friendly transformation. The payment callback page specifically surfaces `rawStatus` from PesaPal.  
**Impact:** Internal error messages, stack details, or PesaPal API internals may be displayed to users, providing information useful for attackers and a poor user experience.  
**Fix:** Map known error codes to user-friendly strings; display a generic fallback for unexpected errors; log raw errors server-side only.

---

### ### [P1] — Upgrade Payment Form Sends Empty User Fields

**File:** `apps/dashboard/src/app/usage/page.tsx:103-110`  
**Category:** DataIntegrity  
**Finding:** `handlePlanAction` POSTs `{ plan, firstName: '', lastName: '', phone: '' }` with hardcoded empty strings. PesaPal payment systems typically require customer name/phone for checkout personalization and receipts.  
**Impact:** PesaPal checkout may display blank customer name; receipts may be incomplete; potential PesaPal API validation failures for plans requiring customer data.  
**Fix:** Add a pre-checkout modal to collect first name, last name, and phone number; or pre-populate from the user's profile data.

---

### ### [P1] — `/notifications` Page Has No Auth Enforcement at Runtime

**File:** `apps/dashboard/src/app/notifications/page.tsx`  
**Category:** Security  
**Finding:** The page renders "Coming soon" with zero data fetching and no call to `/api/auth/me`. Middleware only checks cookie existence. An unauthenticated user with any stale cookie value can reach and render this page.  
**Impact:** Minor currently (no data shown), but establishes a pattern where stub pages bypass auth; could become a real issue when the page is implemented.  
**Fix:** Add `useEffect` auth check or move to a server component with cookie-verified redirect.

---

### ### [P1] — `window.confirm()` Used for Destructive Bulk Delete in Admin

**File:** `apps/dashboard/src/app/admin/page.tsx:125`  
**Category:** API / UX  
**Finding:** Bulk deletion of multiple users uses the browser's native `window.confirm()` instead of the custom confirmation modal used for single deletes. `window.confirm` is blocked in some browser contexts (iframes, certain CSP policies) and provides no accessible alternative.  
**Impact:** May silently fail to confirm in certain environments; inconsistent UX; not accessible.  
**Fix:** Replace `confirm()` with the same React modal pattern used for single-user deletion.

---

### ### [P1] — Navigation Component Calls `/api/auth/me` on Every Path Change

**File:** `apps/dashboard/src/components/Navigation.tsx:114-117`  
**Category:** API  
**Finding:** `refreshMe()` is called in two `useEffect` hooks — once on mount, and once on every `pathname` change. Every client-side navigation triggers a new `GET /api/auth/me` fetch.  
**Impact:** Unnecessary API load; repeated auth fetches on every page transition can cause rate-limiting or slow navigation.  
**Fix:** Cache user state in React Context or a global store (zustand, jotai); only re-fetch on explicit events (login, logout, token refresh).

---

### ### [P2] — `console.log` Statements in Production Server Routes

**File:** `apps/dashboard/src/app/api/auth/register/route.ts:16,32`  
**Category:** Security  
**Finding:** The register route logs `{ email, organization }` and the full upstream response status + body prefix on every registration attempt. These log lines are in a production server route, not behind a `NODE_ENV === 'development'` guard.  
**Impact:** User email addresses and organization names are logged to server output, potentially captured in logging infrastructure. Upstream response bodies may contain tokens or sensitive details.  
**Fix:** Remove `console.log` statements; use structured logging with a logger that respects log levels (debug/info) and is disabled in production, or guard with `if (process.env.NODE_ENV !== 'production')`.

---

### ### [P2] — `console.error` with Full Error Object in Production Usage Page

**File:** `apps/dashboard/src/app/usage/page.tsx:58`  
**Category:** Security  
**Finding:** `.catch((err) => console.error('Failed to load plan info:', err))` logs the full error object (may include response bodies, stack traces) to the browser console in production.  
**Impact:** Sensitive error details visible in browser DevTools; may include API internals.  
**Fix:** Log only `err.message` in production; use a logger with environment-based filtering.

---

### ### [P2] — Security Diagnostic Tag Incorrectly Mapped

**File:** `extensions/vscode/src/diagnostics/DiagnosticsManager.ts:73-75`  
**Category:** Logic  
**Finding:** Issues with `tags.includes('security')` are assigned `vscode.DiagnosticTag.Unnecessary`, which renders as a strikethrough/faded style in VS Code (intended for dead code). Security issues should have high visibility, not be visually de-emphasized.  
**Impact:** Security findings appear visually dimmed in the editor, reducing developer attention to the most critical issues.  
**Fix:** Remove the `Unnecessary` tag for security issues, or use a custom decoration/codicon instead. If tagging is needed, use no tag (defaults to solid underline) for security issues.

---

### ### [P2] — Quick Fix Providers Registered in Package but Dead in activate()

**File:** `extensions/vscode/src/extension.ts:1469`, `extensions/vscode/src/quickFix/quickFixProvider.ts`, `extensions/vscode/src/providers/*.ts`  
**Category:** Architecture  
**Finding:** `QuickFixProvider`, `CodeActionProvider`, `FixCodeActionProvider`, `FixCodeLensProvider`, `HoverProvider`, `InlineCodeLensProvider`, and `InlineDiffProvider` exist as implemented classes but are never registered in `activate()`. The code comment explicitly states "No fix/auto-fix providers are registered (read-only validation mode)."  
**Impact:** Users see no quick-fix lightbulb or code lens in the editor, even though a full implementation exists. Dead code increases bundle size and maintenance burden.  
**Fix:** Either register the providers and enable the feature, or remove/archive the dead code with a clear TODO/milestone comment.

---

### ### [P2] — Auto-Submit on Signup→Login Redirect Has No UX Indication

**File:** `apps/dashboard/src/app/login/page.tsx:27-41`  
**Category:** Logic  
**Finding:** When redirected from signup with `?email=` and `sessionStorage.prefill_password`, the login form auto-submits after 100ms with no visible indication. The user sees a blank form momentarily flash and then redirect.  
**Impact:** Confusing UX; users may not understand they are being logged in automatically; may trigger unexpected navigation if the auto-submit fires for a returning visitor who cleared their password manager.  
**Fix:** Show a brief "Logging you in..." state before the auto-submit, or replace the auto-submit approach with an explicit "Continue" button pre-populated with credentials.

---

### ### [P2] — Missing Empty States on Admin Tables

**File:** `apps/dashboard/src/app/admin/page.tsx:218-230, 271-338`  
**Category:** Logic  
**Finding:** The Recent Validations and Users tables have no empty-state rendering. When `validations` or `users` arrays are empty, the tables render with headers and no rows — broken-looking UI.  
**Impact:** Admin UI looks broken when no data exists (fresh deployment, filtered results).  
**Fix:** Add `{validations.length === 0 && <tr><td colSpan={7} className="...">No recent validations</td></tr>}` patterns.

---

## Summary Table

| ID | Severity | Title | File |
|----|----------|-------|------|
| F01 | P0 | Tokens in URL on IDE OAuth callback | `login/page.tsx`, `login/success/page.tsx`, `signup/page.tsx` |
| F02 | P0 | Non-admin protected pages have no server-side JWT validation | `middleware.ts` |
| F03 | P0 | `NEXT_PUBLIC_API_URL` used as fallback for server-side backend URL | `api/auth/login/route.ts` + 5 others |
| F04 | P1 | Hardcoded production API URL in extension source | `ValidationClient.ts`, `extension.ts` |
| F05 | P1 | Raw API errors displayed to users | `billing/page.tsx`, `admin/page.tsx`, `payment-callback/page.tsx` |
| F06 | P1 | Upgrade form sends empty firstName/lastName/phone to PesaPal | `usage/page.tsx` |
| F07 | P1 | Notifications page has no runtime auth enforcement | `notifications/page.tsx` |
| F08 | P1 | `window.confirm` used for destructive bulk delete | `admin/page.tsx` |
| F09 | P1 | Navigation re-fetches `/api/auth/me` on every page change | `Navigation.tsx` |
| F10 | P2 | `console.log` of user email in production register route | `api/auth/register/route.ts` |
| F11 | P2 | `console.error` with full error object in usage page | `usage/page.tsx` |
| F12 | P2 | Security issues get `DiagnosticTag.Unnecessary` (dimmed style) | `DiagnosticsManager.ts` |
| F13 | P2 | Quick fix providers implemented but never registered | `extension.ts`, `quickFix/quickFixProvider.ts` |
| F14 | P2 | Auto-submit on login has no UX indication | `login/page.tsx` |
| F15 | P2 | Missing empty states on admin tables | `admin/page.tsx` |
