# Test Coverage Report — AI Validator

> **Filled by**: Phase 9 of the reverse scan
> **Source**: Test files found, CI pipeline, test configuration
> **Purpose**: Map what is tested, what is not, and test quality

---

## Test Infrastructure

| Aspect | Details |
|---|---|
| Test framework | Jest |
| Test runner config | Root jest config: not found; API has `jest` in package.json |
| E2E framework | None |
| Coverage threshold | None enforced |
| CI test gate | No CI pipeline exists |

---

## Test Files Found

| File | Type | Module Tested | Lines of Test |
|---|---|---|---|
| apps/api/__tests__/comprehensiveValidation.test.js | Integration | Validation pipeline | ~200 |
| apps/api/__tests__/programGraph.test.js | Unit | Program graph analysis | ~150 |
| apps/api/__tests__/runnerGraphContext.test.js | Unit | Runner graph context | ~150 |
| apps/api/__tests__/test.js | Minimal | Basic sanity | ~10 |
| apps/api/test-e2e-autofix.mjs | E2E (manual) | Autofix pipeline | ~200 |

---

## Test Coverage by Module

| Module | Test File | What's Tested | What's NOT Tested | Coverage Estimate |
|---|---|---|---|---|
| Routes/Auth | None | — | Login, register, token refresh, email verification, password change, API key generation | 0% |
| Routes/Validate | None | — | All validation endpoints (sync, async, streaming, batch, scoped, discover, code, text, design) | 0% |
| Routes/Admin | None | — | All admin endpoints | 0% |
| Routes/Feedback | None | — | All feedback endpoints | 0% |
| Routes/Usage | None | — | All usage endpoints | 0% |
| Routes/Plan | None | — | Plan upgrade, PesaPal IPN, invoice listing | 0% |
| Routes/ModelProviders | None | — | CRUD model providers, test, list models | 0% |
| Middleware/Auth | None | — | JWT verification, API key auth, error cases, account status | 0% |
| Middleware/CreditCheck | None | — | BYOK detection, balance checks | 0% |
| Middleware/QuotaCheck | None | — | Monthly quota limit enforcement | 0% |
| Middleware/AbuseProtection | None | — | Device fingerprinting, rate limiting | 0% |
| Services/CreditService | None | — | Deduct, reserve, setPlan, checkAndConsumeQuota | 0% |
| Services/QueueService | None | — | Job enqueue, status, cleanup | 0% |
| Services/PesaPalService | None | — | Token, IPN, submitOrder, getTransactionStatus | 0% |
| Services/UserConcurrencyService | None | — | Slot acquire, release, renew, canEnqueue | 0% |
| Services/AbuseProtectionService | None | — | Fingerprint, abuse check, device management | 0% |
| Services/DiskCache | None | — | Get, set, delete with TTL | 0% |
| Services/ValidationCache | None | — | In-memory cache | 0% |
| Services/StreamingService | None | — | SSE streaming | 0% |
| Models | None | — | All Mongoose models and schema validation | 0% |
| Orchestrator | programGraph.test.js, runnerGraphContext.test.js | Program graph, runner context | Core validation orchestration, AI input building, truth pack, file slicing | ~20% |
| Validators | None | — | Validator registry, manager, individual validators | 0% |
| Integrations/GitHub PR | None | — | Webhook verification, pipeline, formatter | 0% |
| Integrations/Autofix | test-e2e-autofix.mjs | Manual E2E (not automated) | Router endpoints, cline-engine, snapshot-store | ~5% (manual) |
| Dashboard | None | — | All pages, API routes, components | 0% |
| CLI | None | — | All CLI commands | 0% |
| Worker | None | — | Job handler, concurrency, credit deduction | 0% |

---

## Test Quality Assessment

| Aspect | Assessment |
|---|---|
| Test type breakdown | Manual E2E tests (autofix) + 3 unit/integration tests for orchestrator internals |
| Auth/RBAC tests | NONE — no tests verify that authenticate/requireAdmin guards work |
| Error path tests | NONE — only happy path orchestrator tests exist |
| Database mocking | Not applicable — tests appear to use real MongoDB |
| Test isolation | Unknown — no setup/teardown patterns visible |
| Assertion quality | Unknown from file list |

---

## Test Coverage Findings

| Severity | Rule | Module | Finding | Fix |
|---|---|---|---|---|
| P0 | TEST-001 | EVERY module | No automated tests for any route, middleware, or service | Build out test suite starting with auth and credit logic |
| P1 | TEST-002 | Auth system | No auth/rbac tests — guards could be bypassed without detection | Add tests for authenticate, requireAdmin, requirePlan |
| P1 | TEST-003 | CreditService | Credit deduction is financial logic with zero tests | Add tests for deduct, reserveAndDeduct (atomicity), hasCredits |
| P1 | TEST-004 | Worker | Async validation worker has no tests — job handler, concurrency, cache, credit deduction | Add integration tests with test MongoDB |
| P1 | TEST-005 | PesaPal integration | Payment integration with zero tests — incorrect billing is financial loss | Add mock-based tests for checkout, IPN, verify flows |
| P1 | TEST-006 | Dashboard | Dashboard has no tests | Add component tests and API route tests |
| P2 | TEST-007 | Entire project | No CI pipeline runs tests | Create GitHub Actions workflow |
| P2 | TEST-008 | Orchestrator | Existing orchestrator tests may not cover new streaming/slicing logic | Update tests to cover all validation modes |
| P2 | TEST-009 | Edge cases | No tests for: quota exceeded, credit exhaustion, BYOK bypass, concurrency limits, rate limiting | Add test matrix for plan-based behaviors |
