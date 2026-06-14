# Product Requirements Document — Villa Code (AI Validator)

> Status: RECONSTRUCTED from reverse scan. Evidence source: discovery phases 01–10, 2026-06-12.
> This document describes what the code ACTUALLY implements, not what was planned.

---

## 1. Product Vision & Goals

**Villa Code** is an AI-powered code validation and review platform targeting developers in East Africa and globally. The product's stated differentiators are:

- **Privacy-first**: local-only mode, PII redaction, opt-in for third-party AI models
- **Multi-validator ensemble**: combines static analysis (ESLint, TypeScript, tree-sitter) with LLM reviewers for consensus-based results
- **IDE-native**: inline diagnostics, quick fixes, and real-time feedback directly in VS Code

**What is ACTUALLY built** (vs. what the README promises):
- The ensemble validator is **partially built** — only the Claude/Anthropic validator is active; other validators are loaded but filtered by a hardcoded allowlist (`validators/index.ts`)
- Privacy/local-only mode is **overridden** in the orchestrator — the code silently sets privacy mode to `third-party-allowed` regardless of user preference
- Quick fix providers exist in code but are **not registered** in the extension — the extension is read-only validation only
- Real-time streaming is **fake** — a character drip over a computed response, not real SSE from the AI

---

## 2. User Types

| Role | Enum Value | Description | Actual Enforcement |
|------|-----------|-------------|-------------------|
| User | `user` | Standard developer account | Default role on registration |
| Admin | `admin` | Platform administrator | Router-level `requireAdmin` check on all `/api/v1/admin` routes — IMPLEMENTED |
| Enterprise | `enterprise` | Enterprise customer | Role exists in enum; no enterprise-specific logic found beyond plan limits |

### Plans

| Plan | Monthly Validations | AI Calls | Initial Credits (tokens) |
|------|--------------------|-----------|-----------------------|
| free | 100 | 25 | 100,000 tokens (~50 display credits) |
| pro | 1,000 | 500 | defined in `config/plans.ts` |
| team | 5,000 | 2,500 | defined in `config/plans.ts` |
| enterprise | unlimited | unlimited | `Number.MAX_SAFE_INTEGER` |

Source: `CreditService`, `config/plans.ts`. Note: `BillingService` has conflicting in-memory plan definitions — trust `config/plans.ts` only.

---

## 3. Core Features — Implementation Status

### 3.1 Validation Engine
**Status: PARTIAL**

| Sub-feature | Status | Evidence |
|------------|--------|----------|
| Single-file sync validation | IMPLEMENTED | `POST /api/v1/validate/sync` → `orchestrator/index.ts` |
| Single-file streaming (SSE) | IMPLEMENTED (fake stream) | `POST /api/v1/validate/stream` — full response dripped at 50ms/char |
| Async job queue | IMPLEMENTED | `POST /api/v1/validate/async` → Agenda.js MongoDB queue |
| Batch validation (up to 100 files) | IMPLEMENTED | `POST /api/v1/validate/batch` |
| Scoped validation (git-changed files) | IMPLEMENTED | `POST /api/v1/validate/scoped-sync` |
| Workspace-wide streaming session | IMPLEMENTED | `POST /api/v1/validate/stream-session` + SSE `GET /validate/stream/:id` |
| Multi-validator ensemble | PARTIAL | Infrastructure exists; only Claude validator active due to hardcoded allowlist |
| Local-only mode | BROKEN | Privacy mode overridden to `third-party-allowed` in orchestrator |
| PII redaction | INFERRED | `packages/shared/src/privacy/` exists; integration with orchestrator not confirmed |
| Result caching | IMPLEMENTED | DiskCache by content hash + validator version + rules hash |

### 3.2 Credit & Billing System
**Status: PARTIAL — two parallel systems, one is a stub**

| Sub-feature | Status | Evidence |
|------------|--------|----------|
| Credit initialization on registration | IMPLEMENTED | `CreditService.initializeUser()` called in `POST /auth/register` |
| Credit deduction after AI call | IMPLEMENTED | `CreditService.reserveAndDeduct()` — atomic MongoDB operation |
| Monthly quota enforcement | IMPLEMENTED | `quotaCheckMiddleware` → `CreditService.checkAndConsumeQuota()` |
| Plan-based limits | IMPLEMENTED | `config/plans.ts` read by `CreditService` |
| Plan upgrade via payment | IMPLEMENTED | PesaPal → IPN callback → `CreditService.setPlan()` |
| Subscription management | BROKEN (stub) | `BillingService` is in-process Map, lost on restart |
| Usage analytics | BROKEN (stub) | `AnalyticsService` is in-process Map, no persistence |
| Audit trail on plan change | MISSING | `CreditService.setPlan()` resets `totalUsed` to 0, destroying history |

### 3.3 Payment
**Status: IMPLEMENTED with security gaps**

| Sub-feature | Status | Evidence |
|------------|--------|----------|
| PesaPal payment initiation | IMPLEMENTED | `POST /api/v1/plan/upgrade` → `PesaPalService.submitOrder()` |
| IPN webhook callback | IMPLEMENTED (insecure) | `GET /api/v1/plan/ipn` — no signature, no auth — P0 security issue |
| Payment verification polling | IMPLEMENTED | `GET /api/v1/plan/verify/:orderTrackingId` |
| Idempotency guard | PARTIAL | `paidAt` field check prevents double-upgrade; not atomic (TOCTOU) |
| Card data passthrough | PRESENT (PCI risk) | Card numbers flow through API server to PesaPal |

### 3.4 IDE Extension (VS Code)
**Status: PARTIAL**

| Sub-feature | Status | Evidence |
|------------|--------|----------|
| File validation (Ctrl+Shift+V) | IMPLEMENTED | `aiValidator.validateFile` command |
| Inline diagnostics | IMPLEMENTED | `DiagnosticsManager` populates VS Code diagnostic collection |
| Real-time WebSocket progress | IMPLEMENTED | `socket.io-client` in extension |
| Auth (login/logout) | IMPLEMENTED | JWT stored in VS Code SecretStorage (OS keychain) |
| BYOK (bring-your-own-key) | IMPLEMENTED | `ModelProvider` routes + SecretStorage |
| Quick fix suggestions | NOT REGISTERED | Providers exist in code but not in `activate()` |
| Autofix (AI-powered) | BROKEN | 3 bugs cause file changes to revert after 3.5s |
| Incremental validation (diff cache) | IMPLEMENTED | `ClineIncrementalValidator` |
| Multi-IDE (Windsurf, Cursor) | PLANNED | Extension copies exist; not built/published |

### 3.5 Admin Dashboard
**Status: PARTIAL**

| Sub-feature | Status | Evidence |
|------------|--------|----------|
| User listing & management | IMPLEMENTED | `GET /api/v1/admin/users` + dashboard `/admin` page |
| Plan assignment | IMPLEMENTED | `PATCH /api/v1/admin/users/:id/plan` |
| Role management | IMPLEMENTED | `PATCH /api/v1/admin/users/:id/role` |
| Validation history | IMPLEMENTED | `GET /api/v1/admin/validations/recent` |
| Usage analytics | PARTIAL | Backend returns real data; frontend charts use Recharts |
| Notifications page | STUB | Shows "Coming soon" with no content |

### 3.6 GitHub PR Review
**Status: IMPLEMENTED (conditionally mounted)**

- Only mounted when `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_WEBHOOK_SECRET` are all set
- Webhook verification via HMAC — has `GITHUB_WEBHOOK_SKIP_VERIFY` escape hatch (P0 security risk)
- Self-contained module with zero imports from the host project

---

## 4. Non-Functional Requirements

### Performance
| Requirement | Actual | Gap |
|------------|--------|-----|
| No request timeout on sync validation | Rate-limit protection: MISSING | Infinite polling loop in `/validate/sync` can hold Express workers indefinitely |
| Concurrent users per worker | 5 (AGENDA_CONCURRENCY) | Config default is 50 — potential overload |
| Cache hit response | Instant from DiskCache | DiskCache not shared across processes |

### Security
| Requirement | Actual | Gap |
|------------|--------|-----|
| Rate limiting on all endpoints | MISSING | Rate limiters defined but never applied to any route |
| Secrets at rest encrypted | MISSING | User API keys and email OTPs stored plaintext |
| Webhook signature verification | PARTIAL | GitHub: present (with bypass risk). PesaPal: GET IPN, no signature |

### Availability
| Requirement | Actual | Gap |
|------------|--------|-----|
| 3 Render workers | CONFIGURED | render.yaml defines worker-1, worker-2, worker-3 |
| Process restart recovery | BROKEN | BillingService, AnalyticsService, ValidationCache lose all state on restart |

---

## 5. Out of Scope / Planned But Not Built

- **Text validator**: routes exist (`POST /validate/text`) but there is no dedicated text validator plugin
- **Design validator**: route exists (`POST /validate/design`) but no design validator plugin
- **Windsurf / Cursor extensions**: directories present; not buildable
- **Redis integration**: README documents Redis; implementation was deliberately removed and replaced with Agenda + DiskCache; `monitoring/alerts/` still reference Redis/BullMQ metrics
- **Password reset flow**: no `/auth/forgot-password` or `/auth/reset-password` endpoints exist
- **Team management**: `team` plan exists but no team member invitation or management UI/API
- **Enterprise SSO**: referenced in README; not implemented
- **Self-hosting guide**: referenced in README; not implemented

---

## 6. Gaps & Launch Risks

| Risk | Severity | Description |
|------|---------|-------------|
| 14 P0 security vulnerabilities | BLOCKER | Including: unauthenticated payment webhook, arbitrary file write via autofix, WebSocket auth bypass, CORS misconfiguration, plaintext API keys in DB |
| Autofix feature broken | HIGH | 3 specific bugs cause all file edits to revert |
| CI pipeline non-functional | HIGH | Has never passed; provides no safety net |
| Rate limiting absent | HIGH | All endpoints including login are unprotected from brute force |
| In-memory billing/analytics | MEDIUM | Data lost on every deploy |
| Only one validator active | MEDIUM | Multi-validator value proposition not delivered |
