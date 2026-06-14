# Test Coverage Report — [PROJECT NAME]

> **Filled by**: Phase 9 of the reverse scan
> **Source**: All *.spec.ts, *.test.ts files, jest.config, CI config

---

## Coverage Summary

| Metric | Found | Target | Status |
|---|---|---|---|
| Overall line coverage | [n%] | [80%] | 🟢 / 🟡 / 🔴 |
| Backend/service coverage | [n%] | [80%] | |
| Frontend coverage | [n%] | [60%] | |
| E2E tests | [YES/NO] | required | |
| CI coverage gate | [YES/NO] | required | |

---

## Test Infrastructure

| Tool | Used | Notes |
|---|---|---|
| Unit/integration runner | [Jest / Vitest] | |
| Test database | [Real DB / In-memory / Mocked ⚠️] | |
| E2E framework | [Playwright / Cypress / None ⚠️] | |
| Coverage reporter | [lcov / v8 / none] | |
| Coverage threshold in CI | [n% / not enforced ⚠️] | |

---

## Module Test Coverage

| Module | Spec File | Tests Exist | What's Tested | What's Missing | Quality |
|---|---|---|---|---|---|
| [auth] | auth.spec.ts | YES/NO | [happy path / RBAC / error cases] | [what's missing] | [Good/Partial/Poor] |
| [bookings] | bookings.spec.ts | YES/NO | | | |
| [payments] | payments.spec.ts | YES/NO | | | |
| [admin] | admin.spec.ts | YES/NO | | | |

**Modules with NO test file**:
- ⚠️ `[module name]` — [file count in module] files, zero tests

---

## Test Quality Analysis

For each module with tests, document what the tests actually verify:

### [Module Name] Tests

**Total tests**: [n]
**Type breakdown**: [n unit / n integration / n API]

| Test Description | Type | Tests RBAC? | Tests Error Path? | Uses Real DB? |
|---|---|---|---|---|
| [it('should...')] | [unit/integration] | YES/NO | YES/NO | YES/NO |

**Missing test scenarios**:
- ⚠️ No test for 401 (missing auth)
- ⚠️ No test for 403 (wrong permission)
- ⚠️ No test for duplicate/idempotency
- ⚠️ No test for invalid state transition
- ⚠️ No test for cross-tenant access

---

## E2E Coverage

| Critical Flow | E2E Test Exists | File | Covers Happy Path | Covers Error |
|---|---|---|---|---|
| [Register → Verify → Login] | YES/NO | | YES/NO | YES/NO |
| [Primary workflow end-to-end] | YES/NO | | YES/NO | YES/NO |
| [Payment flow] | YES/NO | | YES/NO | YES/NO |

---

## Test Coverage Findings

| Severity | Rule | Module | Finding | Fix |
|---|---|---|---|---|
| P1 | TEST-001 | [module] | No tests at all | Write unit + API tests |
| P1 | TEST-002 | [module] | No RBAC tests | Add 401 + 403 test cases |
| P1 | TEST-003 | [module] | All DB calls mocked | Use test PostgreSQL DB |
| P1 | TEST-004 | [endpoint] | No idempotency test | Test duplicate call behavior |
| P1 | TEST-005 | E2E | No primary workflow E2E | Write Playwright test for golden path |
| P2 | TEST-006 | [module] | Happy path only, no error cases | Add invalid input + edge case tests |
| P2 | TEST-007 | [module] | Tests are all skipped (it.skip) | Fix or delete skipped tests |
