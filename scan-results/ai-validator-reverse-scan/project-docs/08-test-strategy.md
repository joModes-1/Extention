# Test Strategy — Villa Code (AI Validator)

> Evidence source: discovery phase 09. Scan date 2026-06-12.

---

## 1. Current Test Infrastructure

| Tool | Config File | Status |
|------|------------|--------|
| Jest | `apps/worker/jest.config.js` (found) | PARTIAL |
| Jest | `apps/api/` (no jest config confirmed) | UNKNOWN |
| Vitest | Not found | ABSENT |
| Playwright / Cypress | Not found | ABSENT |
| Newman (Postman) | `tests/postman/api-collection.json` (referenced in CI) | MISSING — file doesn't exist |

---

## 2. CI Test Execution Status — BROKEN

The CI pipeline (`github/workflows/ci.yml`) defines the following test jobs. **All fail** because:
- CI uses `npm ci` in a pnpm monorepo (no `package-lock.json`)
- Test script targets (`npm run test:unit`, `npm run test:integration`, `npm run test:api`) do not exist in root `package.json`
- Referenced package `validators/multi-llm-ensemble` does not exist on disk

**No CI test run has ever succeeded.** There is no automated quality gate.

---

## 3. Test Files Found

| File | Type | Module | What It Tests |
|------|------|--------|---------------|
| `apps/worker/__tests__/worker.test.ts` | Unit/Integration | Worker | Agenda job processing, concurrency, error handling |
| `apps/api/test-e2e-autofix.mjs` | E2E script | Autofix | Ad-hoc autofix flow — not a Jest test, manual invocation only |
| `extensions/vscode/test.ts` | Unit | Extension | Basic extension activation |
| `system-validation/` | Ad-hoc scripts | Various | Manual validation output files — not automated tests |

**50+ ad-hoc test scripts at repo root** (`test-*.js`, `test-*.ts`, `curl`, etc.) — these are not automated tests; they are manual debug scripts and should be removed or moved.

---

## 4. Coverage by Module

| Module | Has Tests | Quality | Gap |
|--------|----------|---------|-----|
| `apps/api/src/routes/` | NO | — | All 12+ route handlers untested |
| `apps/api/src/middleware/` | NO | — | auth, rateLimiter, abuseProtection, creditCheck untested |
| `apps/api/src/services/CreditService` | NO | — | Financial logic untested |
| `apps/api/src/services/PesaPalService` | NO | — | Payment flow untested |
| `apps/api/src/services/BillingService` | NO | — | (Stub anyway) |
| `apps/api/src/orchestrator/` | NO | — | Core validation flow untested |
| `apps/api/src/models/` | NO | — | Mongoose schemas untested |
| `apps/api/src/integrations/autofix/` | NO | — | Broken feature, also untested |
| `apps/api/src/integrations/github-pr-review/` | NO | — | |
| `apps/worker/` | YES (partial) | Jest, partial coverage | Job processing tested; error paths unclear |
| `extensions/vscode/` | MINIMAL | Activation only | Commands, auth, API client untested |
| `packages/shared/` | UNKNOWN | | Types/utils coverage unknown |
| `packages/validator-sdk/` | UNKNOWN | | |
| `packages/validators/code/` | UNKNOWN | | |

---

## 5. Test Quality Assessment

- **No RBAC test cases confirmed** — no test verifies that admin routes reject non-admin users
- **No payment flow tests** — PesaPal integration is entirely untested
- **No auth tests** — JWT verification, token expiry, disabled account behavior not tested
- **No error path tests confirmed** — happy path only visible in worker tests
- **No database integration tests** — no test spins up a real MongoDB and exercises queries
- **No E2E test for primary validation workflow** — no test covers: extension triggers validation → API processes → worker runs → result returned

---

## 6. Launch Risk Assessment from Test Gaps

| Risk | Severity | Gap |
|------|---------|-----|
| Financial logic bug (credit deduction negative balance) | P0 | CreditService has zero tests |
| Payment webhook exploited (unauthenticated IPN) | P0 | PesaPalService has zero tests |
| Auth bypass undetected | P0 | Auth middleware has zero tests |
| Rate limiting dead code ships | P1 | No test would catch that limiters are never applied |
| Autofix bugs not caught before deploy | P1 | No automated test for autofix feature |
| Breaking API change undetected | P1 | No route tests, no contract tests |

---

## 7. Recommended Test Additions (Prioritized)

| Priority | Test | File to Create |
|----------|------|---------------|
| P0 | CreditService: deduct, negative balance floor, plan change | `apps/api/src/services/__tests__/CreditService.test.ts` |
| P0 | Auth middleware: valid JWT, expired JWT, disabled user, no header | `apps/api/src/middleware/__tests__/auth.test.ts` |
| P0 | Rate limiting: confirm limiters are actually applied to routes | `apps/api/src/routes/__tests__/auth.routes.test.ts` |
| P1 | PesaPal IPN: TOCTOU guard, TTL edge case, status re-query | `apps/api/src/services/__tests__/PesaPalService.test.ts` |
| P1 | Admin routes: non-admin 403, admin 200 | `apps/api/src/routes/__tests__/admin.routes.test.ts` |
| P1 | Validate routes: auth required, quota exceeded, credit insufficient | `apps/api/src/routes/__tests__/validate.routes.test.ts` |
| P1 | Orchestrator: cache hit, cache miss, validator runner | `apps/api/src/orchestrator/__tests__/index.test.ts` |
| P2 | WebSocket: API key auth rejection (any string should fail) | `apps/api/src/websocket/__tests__/index.test.ts` |
| P2 | Extension: validation command, auth flow | `extensions/vscode/src/__tests__/` |

---

## 8. Fix CI First

Before any new tests have value, the CI pipeline must be fixed:

1. Replace `npm ci` with `pnpm install --frozen-lockfile` in all CI jobs
2. Add `pnpm/action-setup@v4` before `setup-node`
3. Remove or replace non-existent test script targets
4. Remove `validators/multi-llm-ensemble` from the unit-test matrix (package doesn't exist)
5. Set coverage threshold in Jest config (recommend minimum 60% for `apps/api/src/services/`)
