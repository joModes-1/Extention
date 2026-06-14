# Gap Analysis & Master Flaw Report — AI Validator

> **Filled by**: Phase 10 — Synthesis of all 9 previous phases
> **Purpose**: Everything that's missing, wrong, or needs to change

---

## Section A: Documentation Gaps

| # | Document | Status | Notes |
|---|---|---|---|
| 01 | Executive Summary | MISSING | No product-level summary |
| 02 | PRD (user stories, business rules) | MISSING | No formal PRD |
| 03 | Cleaned SRS (requirement IDs) | MISSING | No requirement IDs |
| 04 | Requirements Matrix | MISSING | No requirement inventory |
| 05 | Non-Functional Requirements | MISSING | No NFRs documented |
| 06 | Domain Model & Glossary | MISSING | No domain model doc |
| 07 | System Architecture | PARTIAL | Only implicit in code structure |
| 08 | Technology Stack ADRs | MISSING | No ADRs |
| 09 | Database Design | PARTIAL | Schema in models/ |
| 10 | API Specification | PARTIAL | Self-documented endpoint list |
| 11 | UI/UX Specification | MISSING | No UI spec |
| 12 | Auth/Permissions Matrix | MISSING | Rules only in middleware code |
| 13 | Security Threat Model | MISSING | No threat model |
| 14 | Implementation Plan | MISSING | No phased plan |
| 15 | Task Breakdown | MISSING | No task files |
| 16 | Test Plan & Quality Strategy | MISSING | No test plan |
| 17 | DevOps & Deployment | MISSING | No deployment docs |
| 18 | Observability & Monitoring | MISSING | No monitoring docs |
| 19 | Coding Standards | MISSING | No documented standards |
| 20 | Risk Register | MISSING | No risk register |
| 21 | Acceptance Criteria | MISSING | No acceptance criteria |
| 22 | README (project root) | MISSING | Only app-level READMEs |
| 23 | Open Questions & Assumptions | MISSING | No open questions doc |
| 24 | Traceability Matrix | MISSING | No traceability |
| 25 | Repository Structure | MISSING | No repo structure doc |
| 26 | Production Runbook | MISSING | No runbook |

---

## Section B: Feature Gaps

| Feature | Status | Description |
|---|---|---|
| Team workspace | NOT IMPLEMENTED | Referenced in plans, no implementation |
| Enterprise on-prem deployment | NOT IMPLEMENTED | Referenced in plans, no implementation |
| WebSocket job notifications | PARTIAL | Socket.IO exists, not integrated with Agenda |
| Refresh token rotation | NOT IMPLEMENTED | 7-day tokens with no rotation |
| Token blacklist / logout | NOT IMPLEMENTED | No invalidation mechanism |
| Rate limiting on validate routes | DISABLED | Comment says disabled |
| Coverage threshold enforcement | NOT IMPLEMENTED | No CI |
| Seed data | MISSING | No seed script |
| Email templates | PARTIAL | Inline HTML in code |

---

## Section C: Security Findings (Standardized IDs)

### P0 — Critical (13 items)

| ID | Title | File:Line |
|---|---|---|
| SEC-001 | Unauthenticated stream endpoints | validate.ts:1047,1150 |
| SEC-005 | Live production credentials in .env | .env (entire file) |
| SEC-005 | .env.example with real MongoDB host | .env.example:6 |
| SEC-008 | PesaPal IPN no signature verification | plan.ts:170-198 |
| SEC-009 | Raw card data accepted | PesaPalService.ts:122-154 |
| SEC-010 | Webhook not idempotent | plan.ts:170-198 |
| — | API keys stored PLAINTEXT in DB | ModelProvider.ts:35 |
| — | Sync validation infinite polling | validate.ts:472-488 |
| — | Credit balance can go negative | CreditService.ts:405-411 |
| — | Cline yolo-mode bypasses file security | autofix/router.ts:96-108 |
| DATA-002 | No state machine guard on Validation.status | Validation.ts:66-71 |
| DATA-003 | Related records not in transactions | Multiple services |
| LOGIC-001 | Financial deduction without balance check | CreditService.ts:405-411 |

### P1 — Important (15 items)

| ID | Title | File:Line |
|---|---|---|
| SEC-013 | No rate limiting on login/register | auth.ts:46,198 |
| SEC-014 | No rate limiting on plan upgrade | plan.ts:83 |
| SEC-015 | JWT secret with known default fallback | config/index.ts:48-52 |
| SEC-019 | No explicit CSP header | server.ts:36 |
| SEC-020 | TODO/FIXME security comments | Multiple files |
| — | No refresh token rotation | auth.ts:303-340 |
| — | No logout token invalidation | middleware/auth.ts |
| — | Email verification code plaintext | User.ts:81-82 |
| — | Legacy plaintext API keys still supported | auth.ts:52 |
| — | Open debug endpoint leaks API response | modelProviders.ts:212-238 |
| — | SSRF risk in model provider baseUrl | modelProviders.ts:51-105 |
| — | Admin hard-deletes users | admin.ts:192-211 |
| DATA-004 | Hard delete on business records | admin.ts:200-204 |
| DATA-012 | Sensitive data stored plaintext | ModelProvider.ts |
| TEST-001 | No tests for any module | All modules |

### P2 — Improvements (~12 items)

| ID | Title |
|---|---|
| SEC-020 | TODO/FIXME comments in code |
| API-008 | No OpenAPI/Swagger documentation |
| API-009 | Stack traces in dev error responses |
| DATA-011 | No formal database migrations |
| LOGIC-006 | Dead code / commented-out blocks |
| ARCH-003 | Console.log alongside structured logger |
| TEST-006 | Tests only test happy path |
| — | No CI/CD pipeline |
| — | No Dockerfile |
| — | Project-level README missing |
| — | Loading states in dashboard missing |

---

## Section D: Data Integrity Findings

| ID | Title | Severity | Fix |
|---|---|---|---|
| DATA-002 | No state machine guard | P0 | Add pre-save transition validation to Validation.status |
| DATA-003 | No transaction wrapping | P0 | Wrap multi-step operations in DB transactions |
| DATA-004 | Hard delete on business records | P1 | Soft-delete with user.status='deleted' |
| DATA-011 | No formal migrations | P2 | Implement migrate-mongo |
| DATA-012 | Sensitive data plaintext | P1 | Encrypt API keys at rest |

---

## Section E: API Findings

| ID | Title | Severity |
|---|---|---|
| SEC-001 | Unauthenticated stream endpoints | P0 |
| API-001 | No input validation on unauthenticated routes | P1 |
| API-003 | Webhook not idempotent | P1 |
| API-004 | No pagination on admin/stats | P1 |
| API-008 | No OpenAPI annotations | P2 |
| API-009 | Stack traces in dev errors | P2 |

---

## Section F: Test Coverage Gaps

| ID | Title | Severity |
|---|---|---|
| TEST-001 | No tests for any module | P1 |
| TEST-002 | No RBAC tests | P1 |
| TEST-004 | No idempotency tests | P1 |
| TEST-005 | No E2E test | P1 |
| TEST-006 | Happy path only | P2 |

---

## Section G: Prioritized Action Plan

### P0 — Fix This Week (13 items)

1. Rotate ALL live credentials in .env — they're exposed on disk.
2. Fix .env.example with full placeholder values.
3. Add authenticate middleware to stream status/delete endpoints.
4. Add PesaPal IPN signature verification.
5. Remove raw card data from payment flow.
6. Add idempotency to webhook processing.
7. Encrypt ModelProvider.apiKey at rest.
8. Add timeout guard to sync validation polling.
9. Add $gte balance guard to CreditService.deductActual.
10. Restrict Cline autofix to workspace directory. Disable yolo-mode.
11. Add state machine validation on Validation.status transitions.
12. Wrap multi-step state transitions in DB transactions.
13. Fix deductActual to prevent negative credit balances.

### P1 — Fix Before Release (15 items)

1. Rate limiting on login/register endpoints.
2. Rate limiting on plan upgrade endpoint.
3. Remove default JWT secret fallback.
4. Configure explicit CSP headers.
5. Implement refresh token rotation.
6. Implement token blacklist for logout.
7. Hash email verification codes before storage.
8. Complete legacy API key migration, remove plaintext path.
9. Remove or admin-restrict /test-debug endpoint.
10. Validate model provider baseUrl against allowlist.
11. Soft-delete user accounts instead of hard-delete.
12. Add missing indexes on frequently queried columns.
13. Encrypt sensitive data at rest (API keys, verification codes).
14. Build test suite starting with auth and credit logic.
15. Document all 15+ missing env vars in .env.example.

### P2 — Scheduled Technical Debt

1. CI/CD pipeline with lint, typecheck, test gates.
2. Dockerfile for reproducible deployments.
3. Replace console.log with structured winston logger.
4. Project-level README with setup instructions.
5. Standardize error response shapes across all endpoints.
6. Remove commented-out dead code.
7. Formal database migration system.
8. Loading/skeleton states in dashboard.
9. Unit tests for error paths and edge cases.

---

## Summary Statistics

| Metric | Count |
|---|---|
| Total endpoints discovered | ~56 |
| Total service methods documented | ~55 |
| Total database tables documented | 8 |
| **Total flaws found** | **~40** |
| P0 (critical) | 13 |
| P1 (important) | 15 |
| P2 (improvement) | ~12 |

### Top 5 Most Critical Findings

1. **SEC-005 — Live production credentials on disk**: The `.env` file contains ~15 live credentials (MongoDB, Redis, OpenRouter API key, PesaPal, SMTP, GitHub App private key, GitHub OAuth, JWT secret). Any user with filesystem access compromises 7+ external services.

2. **SEC-008 — PesaPal IPN no signature verification**: Anyone who discovers an orderTrackingId can trigger free plan upgrades without paying. Direct billing bypass.

3. **API keys stored in plaintext in DB**: `ModelProvider.apiKey` is unencrypted. A database breach exposes all user BYOK provider keys.

4. **SEC-001 — Unauthenticated stream endpoints**: Two stream-control endpoints have zero authentication. Session hijacking and denial-of-service possible.

5. **Credit balance can go negative + no transaction safety**: 3 separate P0 data integrity issues in billing — the core financial mechanism has no guard against negative balances, no transaction wrapping, and best-effort fire-and-forget deduction.
