# Master Gap & Flaw Report — [PROJECT NAME]

> **Filled by**: Phase 10 — synthesis of all previous phases
> **Date scanned**: [YYYY-MM-DD]
> **Scanned by**: [AI scan / manual audit]

---

## Deployment Readiness Verdict

```
┌─────────────────────────────────────────────────────────┐
│  DEPLOYMENT STATUS: 🔴 BLOCKED / 🟡 CONDITIONAL / 🟢 READY │
│                                                         │
│  P0 Issues (production blockers): [n]                   │
│  P1 Issues (fix before release):  [n]                   │
│  P2 Issues (technical debt):      [n]                   │
│                                                         │
│  Top 5 critical issues:                                 │
│  1. [Finding] — [file:line]                             │
│  2. [Finding] — [file:line]                             │
│  3. [Finding] — [file:line]                             │
│  4. [Finding] — [file:line]                             │
│  5. [Finding] — [file:line]                             │
└─────────────────────────────────────────────────────────┘
```

---

## Scan Coverage Summary

| Category | Items Discovered | Flags Found |
|---|---|---|
| Database tables | [n] | [n] |
| API endpoints | [n] | [n] |
| Service methods | [n] | [n] |
| Frontend pages | [n] | [n] |
| External integrations | [n] | [n] |
| Test files | [n] | [n] |
| **Total findings** | | **[P0: n, P1: n, P2: n]** |

---

## Section A: Documentation Gaps

> Standard documents that should exist but don't (or are severely outdated)

| Document | Status | Notes | Priority |
|---|---|---|---|
| Executive Summary | EXISTS / MISSING / OUTDATED | | P1 |
| Product Requirements Document | EXISTS / MISSING / OUTDATED | | P1 |
| System Architecture | EXISTS / MISSING / OUTDATED | | P1 |
| API Specification | EXISTS / MISSING / OUTDATED | | P1 |
| Domain Model / State Machines | EXISTS / MISSING / OUTDATED | | P1 |
| Database Design | EXISTS / MISSING / OUTDATED | | P1 |
| Security Threat Model | EXISTS / MISSING / OUTDATED | | P1 |
| Auth/Permissions Matrix | EXISTS / MISSING / OUTDATED | | P1 |
| Test Plan | EXISTS / MISSING / OUTDATED | | P2 |
| Production Runbook | EXISTS / MISSING / OUTDATED | | P1 |
| Deployment Guide | EXISTS / MISSING / OUTDATED | | P1 |
| README (accurate) | EXISTS / MISSING / OUTDATED | | P2 |
| .env.example (complete) | EXISTS / MISSING / OUTDATED | | P1 |

**Documentation gaps to fill**: [n] documents missing or outdated

The output files from this scan (`01-discovered-structure.md` through `09-test-coverage-report.md`) serve as first-draft documentation for the missing docs above.

---

## Section B: Feature Gaps

> Features referenced in UI, tests, or comments but not fully implemented

| Feature | Where Referenced | Implementation Status | Impact |
|---|---|---|---|
| [feature name] | [file:line] | [partial / stub / TODO comment] | [what breaks] |

---

## Section C: P0 Security Findings

> Fix these before ANY production deployment. Each one is a potential breach or financial fraud vector.

| ID | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| S-001 | SEC-001 | [file:line] | [endpoint with no auth guard] | [exact fix] |
| S-002 | SEC-003 | [file:line] | [companyId from request body] | [exact fix] |
| S-003 | SEC-008 | [file:line] | [webhook without signature check] | [exact fix] |
| S-004 | SEC-009 | [file:line] | [raw card field accepted] | [exact fix] |
| S-005 | SEC-011 | [file:line] | [private doc in public bucket] | [exact fix] |

---

## Section D: P0 Data Integrity Findings

| ID | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| D-001 | DATA-001 | [file:line] | Float used for money | Change to Decimal |
| D-002 | DATA-002 | [file:line] | State transition with no guard | Add status check |
| D-003 | DATA-003 | [file:line] | Multi-write without transaction | Wrap in $transaction |

---

## Section E: P1 API Findings

| ID | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| A-001 | API-001 | [file:line] | No DTO validation on endpoint | Add DTO class |
| A-002 | API-003 | [file:line] | State transition not idempotent | Add duplicate detection |
| A-003 | API-004 | [file:line] | List endpoint with no pagination | Add take/skip + total |
| A-004 | API-007 | [file:line] | No audit log on sensitive mutation | Add audit log write |

---

## Section F: P1 Test Coverage Gaps

| Module | Missing Tests | Priority |
|---|---|---|
| [module] | No tests at all | P1 |
| [module] | No RBAC tests | P1 |
| [endpoint] | No idempotency test | P1 |
| E2E | No primary workflow test | P1 |

---

## Section G: Prioritized Action Plan

### Immediate (P0 — before any production deploy)

| Order | Action | Estimated Effort | Owner |
|---|---|---|---|
| 1 | Fix missing auth guards: [list endpoints] | [hrs] | |
| 2 | Fix companyId from session: [list locations] | [hrs] | |
| 3 | Add webhook signature verification: [providers] | [hrs] | |
| 4 | Fix Float money fields: [list columns] | [hrs] | |
| 5 | Wrap untransacted multi-writes: [list methods] | [hrs] | |

### Before Next Release (P1)

| Order | Action | Estimated Effort |
|---|---|---|
| 1 | Add rate limiting to: [endpoint list] | |
| 2 | Add DTO validation to: [endpoint list] | |
| 3 | Make state transitions idempotent: [list] | |
| 4 | Write RBAC tests for: [module list] | |
| 5 | Write idempotency tests for: [endpoint list] | |
| 6 | Add audit logs for: [action list] | |

### Technical Debt (P2)

| Action | Estimated Effort |
|---|---|
| Add OpenAPI annotations to all endpoints | |
| Add structured logging throughout | |
| Set up E2E Playwright test suite | |
| Document all 26 project docs | |

---

## Appendix: All Findings (Flat List)

> Complete list sorted by severity for tracking/ticketing

| ID | Severity | Category | Rule | File:Line | Title |
|---|---|---|---|---|---|
| F-001 | P0 | Security | SEC-001 | [file:line] | [short title] |
| F-002 | P0 | Data | DATA-001 | [file:line] | [short title] |
| ... | ... | ... | ... | ... | ... |
