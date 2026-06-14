# Phase 9 — Test Coverage Report
**Project**: AI Validator (Villa Code)
**Date**: 2026-06-12
**Auditor**: Quality Engineering Agent

---

## Executive Summary

Test coverage is critically deficient. Across a monorepo with six applications and packages, only **five test files** exist that contain real test logic. The CI workflow references test commands (`test:unit`, `test:integration`, `test:api`, `test:e2e`, `test:performance`) that do not exist in any `package.json`. The worker app has an empty `__tests__` directory. The dashboard (Next.js) has zero tests. The primary validation API routes, auth middleware, all business-logic services, and the GitHub PR-review integration have no test coverage whatsoever.

**Total real test files found: 5**
**Total modules with any test coverage: 3 of ~30**

---

## 1. Test Infrastructure

### Frameworks
- **Jest** — declared in `apps/api/package.json` and `apps/worker/package.json`
- **ts-jest** — declared as devDependency in `apps/worker/package.json`; no jest config in `apps/api`
- **No Playwright, no Cypress, no Mocha, no Vitest** anywhere in the project

### Jest Configuration

| Location | Config File | Status |
|---|---|---|
| `apps/api/` | None found | Missing — no jest.config.ts/js |
| `apps/worker/` | `jest.config.js` | Exists; points to `src/__tests__/**/*.test.ts` (directory is empty) |
| `extensions/vscode/` | None found | Missing |
| `packages/*` | None found | Missing in all packages |

`apps/worker/jest.config.js` also sets `roots: ['<rootDir>/src', '<rootDir>/../../']`, which causes Jest to walk two levels up into the monorepo root — an unintentional scope leak.

### Test Scripts

**Root `package.json`**:
- `"test": "turbo run test"` — delegates to per-workspace `test` scripts
- `"test:stress"` — single script pointing at `apps/worker`; targets a file path that is not a test file

**`apps/api/package.json`**:
- `"test": "npm run build && jest"` — compiles then runs Jest; no jest config present, so Jest uses defaults and finds the three `.test.js` files in `__tests__/`

**`apps/worker/package.json`**:
- `"test": "jest"` — runs with `jest.config.js` which points to the empty `__tests__` directory; produces zero tests

**`extensions/vscode/package.json`**:
- No `test` script defined at all

**`packages/shared/package.json`**, **`packages/validator-sdk/package.json`**:
- No `test` script defined

### CI Workflow (`.github/workflows/ci.yml`) — Gap Analysis

The CI pipeline calls scripts that do not exist:

| CI Job | Script Called | Exists? |
|---|---|---|
| `unit-tests` | `npm run test:unit --workspace=packages/validator-sdk` | No `test:unit` in any package |
| `unit-tests` | `npm run test:unit --workspace=packages/shared` | No `test:unit` in any package |
| `unit-tests` | `npm run test:unit --workspace=packages/validators/multi-llm-ensemble` | Package `multi-llm-ensemble` does not exist |
| `integration-tests` | `npm run test:integration` | No script at root or in any package |
| `e2e-tests-vscode` | `npm run test:e2e --workspace=extensions/vscode` | No `test:e2e` or `test` script in vscode package |
| `api-tests` | `npm run test:api` | No script at root |
| `api-tests` | `npx newman run tests/postman/api-collection.json` | `tests/postman/` directory does not exist |
| `worker-tests` | `npm run test --workspace=apps/worker` | Script exists but produces 0 tests (empty dir) |
| `performance` | `npm run test:performance` | No script at root or in any package |

**The entire CI pipeline will fail on every job that involves testing.** Only the `lint` and `security` jobs have any chance of passing.

---

## 2. Test Files Found (Complete Inventory)

### 2.1 `apps/api/__tests__/comprehensiveValidation.test.js`

| Attribute | Value |
|---|---|
| Type | Integration (runs against compiled `dist/`) |
| Framework | Jest (no config; relies on Jest defaults) |
| Real DB | No — no DB, no network; exercises orchestrator in-process |
| Auth tested | No |
| Error paths | No |

**What it tests**: Loads all registered validators, runs them on a hard-coded file `test-comprehensive-errors.ts` (which must exist at the repo root), merges results, and asserts:
- `results` and `merged` are arrays
- `merged.length > 0`
- Every merged issue has a valid severity (`critical|major|minor|info`)
- Every merged issue has a `range` with numeric `startLine/startCol/endLine/endCol >= 1`

**Gaps**: Single happy-path only. No test for empty file, unparseable file, validator timeout, network failure, or partial validator failure. Requires `test-comprehensive-errors.ts` to exist at build time (a build artifact dependency, fragile). No assertions on specific issue types, counts, or rule IDs — the test would pass even if all validators silently produced zero issues as long as `merged` is non-empty.

---

### 2.2 `apps/api/__tests__/runnerGraphContext.test.js`

| Attribute | Value |
|---|---|
| Type | Unit/Integration (in-memory, compiled dist) |
| Framework | Jest |
| Real DB | No |
| Auth tested | No |
| Error paths | No |

**What it tests**: Verifies that the `runValidators` orchestrator (Layer 3) passes `programGraph`, `programGraphSummary`, and `programGraphSlices` in `context` to AI validators. Uses two stub validators (local + AI) with hand-crafted issue data. Asserts structure of graph objects.

**Gaps**: No test for `privacyMode: 'local-only'` blocking AI validator from receiving context. No test for malformed input, empty validators array, or validator throwing an exception. Single scenario.

---

### 2.3 `apps/api/__tests__/programGraph.test.js`

| Attribute | Value |
|---|---|
| Type | Unit (in-memory, compiled dist) |
| Framework | Jest |
| Real DB | No |
| Auth tested | No |
| Error paths | No |

**What it tests**: `NormalizationService.buildProgramGraphFromContent` and `buildProgramGraphSlicesForIssues`. Five test cases:
1. CFG/DFG/call/await/event/state edge kinds exist for a sample function
2. Graph invariants: stable IDs, valid edge references, all layer kinds present
3. CFG models `switch`/`try-catch-finally` correctly
4. Determinism: calling twice produces identical JSON
5. Slicing is deterministic and bounded; a prompt-budgeting helper respects `cfg` edge priority

**Quality**: This is the best-written test file. Assertions are specific, covering structural correctness and determinism. However:
- No negative tests (e.g., empty string input, non-TypeScript input, syntax error in code)
- The prompt-budgeting test (case 5) directly requires `packages/validators/code/openai/index.js` by path, making it a brittle cross-package dependency
- No test for JavaScript (only TypeScript tested)

---

### 2.4 `apps/api/__tests__/test.js`

| Attribute | Value |
|---|---|
| Type | Fixture file (not a test) |
| Framework | N/A |
| Real DB | N/A |
| Auth tested | N/A |
| Error paths | N/A |

**What it contains**: A plain JavaScript snippet full of deliberate ESLint violations (unused vars, eval, no-console, etc.). This is a test _fixture_ used as input for `comprehensiveValidation.test.js`, not a test suite. It contains no `describe`/`it`/`expect` blocks. Jest will attempt to run it as a test file (it matches the default `**/__tests__/**/*.js` glob) and report it as an empty test suite, which may trigger a "no tests found" warning.

---

### 2.5 `extensions/vscode/src/incremental/__tests__/diffAnalyzer.test.ts`

| Attribute | Value |
|---|---|
| Type | Unit |
| Framework | Jest (TypeScript) — no jest config found in vscode package |
| Real DB | No |
| Auth tested | No |
| Error paths | Partial (empty file, file deletion) |

**What it tests**: `DiffAnalyzer.computeDiff` and `DiffAnalyzer.getLinesToValidate` with 10 scenarios covering: line addition, removal, modification, multiple changes, range merging, empty file, file deletion, context lines, deduplication, boundary conditions, and exclusion of removed lines.

**Quality**: Reasonable coverage of the `DiffAnalyzer` utility class. However:
- No jest config in `extensions/vscode/package.json` — these tests cannot be run by the CI pipeline (`test:e2e` script does not exist)
- Tests cover the diff utility only; the incremental validation scheduling logic that calls `DiffAnalyzer` is untested
- No test for unicode content, very large files, or Windows-style CRLF line endings

---

### 2.6 `extensions/vscode/src/quickFix/__tests__/quickFixProvider.test.ts`

| Attribute | Value |
|---|---|
| Type | Unit (VSCode API fully mocked) |
| Framework | Jest with `jest.mock('vscode')` |
| Real DB | No |
| Auth tested | No |
| Error paths | Partial (no fix on issue, overlapping fixes, empty history) |

**What it tests**: `QuickFixProvider` — registration, code action provision, batch fix, undo, history clearing, edge cases (multi-line fix, EOF fix). 14 test cases.

**Quality**: Reasonable coverage of the provider itself. Notable issue:
- Entire VSCode API is mocked. The mocks (`new vscode.Diagnostic(...)`, `vscode.Uri.parse(...)`) rely on the mock returning usable stub objects — actual behavior divergence from VSCode's real API will never be caught
- No test for the case where `vscode.workspace.applyEdit` returns `false` (edit rejected)
- The "apply in reverse order" test (line 277) asserts `result.success === true` but the comment says "Would need to inspect the order of edits" — the actual ordering assertion is not implemented, making the test incomplete
- Cannot be run (no jest config, no test script in the vscode package)

---

### 2.7 `extensions/vscode/test.ts` (root of vscode extension)

| Attribute | Value |
|---|---|
| Type | Not a test file |
| Framework | N/A |

**What it contains**: A stub VSCode extension `activate` function that registers three commands intentionally triggering runtime errors (undefined variable, type error, thrown Error). This is a _debug fixture_, not a test. It has no assertions. It is not referenced by any test runner.

---

### 2.8 `apps/api/test-e2e-autofix.mjs`

| Attribute | Value |
|---|---|
| Type | Manual E2E script (not integrated into any test runner) |
| Framework | None — raw Node.js `fetch` calls |
| Real DB | Yes — calls live API at `localhost:3000` |
| Auth tested | Yes (login step) |
| Error paths | Minimal |

**What it tests**: Full autofix flow: login → validate → runAutofix → pollStatus → getDiff → acceptFix. Uses hardcoded test credentials (`jomodes777@gmail.com / password`) and a hardcoded file path (`C:\Users\USER\Downloads\New folder\test-full-repo\testnew.js`) that is machine-specific.

**Quality issues**:
- Hardcoded machine-specific absolute path makes this completely non-portable and will fail on any other machine or CI
- Real credentials hardcoded in source (developer email and password)
- No assertions — the script logs output but uses `throw new Error` only on HTTP status failures. Partial failures (e.g., diff shows no changes, accept returns 200 but nothing changed) are logged but not asserted
- Not integrated with Jest or any test runner; must be run manually with `node test-e2e-autofix.mjs`
- Skips the actual validation step (uses hardcoded issue) to avoid slow AI call — meaning the validate-to-autofix handoff is untested
- No cleanup — accepted changes are permanent on the test file

---

## 3. Module Coverage Matrix

### `apps/api`

| Module/File | Has Tests | What's Covered |
|---|---|---|
| `src/orchestrator/runner.ts` | Partial | Graph context passing (1 scenario) |
| `src/orchestrator/merger.ts` | Partial | Output shape validation (1 scenario) |
| `src/reasoner/normalizationService.ts` | Yes | 5 scenarios for graph building and slicing |
| `src/routes/auth.ts` | None | — |
| `src/routes/validate.ts` | None | — |
| `src/routes/admin.ts` | None | — |
| `src/routes/plan.ts` | None | — |
| `src/routes/usage.ts` | None | — |
| `src/routes/feedback.ts` | None | — |
| `src/routes/agent.ts` | None | — |
| `src/routes/modelProviders.ts` | None | — |
| `src/middleware/auth.ts` | None | — |
| `src/middleware/creditCheck.ts` | None | — |
| `src/middleware/quotaCheck.ts` | None | — |
| `src/middleware/abuseProtection.ts` | None | — |
| `src/middleware/rateLimit.ts` | None | — |
| `src/services/CreditService.ts` | None | — |
| `src/services/ValidationCache.ts` | None | — |
| `src/services/UserConcurrencyService.ts` | None | — |
| `src/services/QueueService.ts` | None | — |
| `src/services/billingService.ts` | None | — |
| `src/services/analyticsService.ts` | None | — |
| `src/services/EmailService.ts` | None | — |
| `src/services/StreamingService.ts` | None | — |
| `src/services/AbuseProtectionService.ts` | None | — |
| `src/models/User.ts` | None | — |
| `src/models/Credit.ts` | None | — |
| `src/models/Validation.ts` | None | — |
| `src/integrations/autofix/` | Manual E2E only | Happy path only, hardcoded |
| `src/integrations/github-pr-review/` | None | — |
| `src/validators/` | None | — |

### `apps/worker`

| Module/File | Has Tests | What's Covered |
|---|---|---|
| `src/worker.ts` | None | `__tests__/` directory is empty |

### `apps/dashboard`

| Module/File | Has Tests | What's Covered |
|---|---|---|
| All Next.js pages/components | None | Zero test files |

### `extensions/vscode`

| Module/File | Has Tests | What's Covered |
|---|---|---|
| `src/incremental/diffAnalyzer.ts` | Yes | 10 unit scenarios |
| `src/quickFix/quickFixProvider.ts` | Yes | 14 unit scenarios (mocked VSCode API) |
| `src/extension.ts` | None | — |
| `src/auth/AuthManager.ts` | None | — |
| `src/auth/SecretsManager.ts` | None | — |
| `src/client/ValidationClient.ts` | None | — |
| `src/client/LocalAIClient.ts` | None | — |
| `src/diagnostics/DiagnosticsManager.ts` | None | — |
| `src/providers/CodeActionProvider.ts` | None | — |
| `src/providers/HoverProvider.ts` | None | — |
| `src/providers/ValidationPanel.ts` | None | — |
| `src/panel/` (all) | None | — |
| `src/memory/` (all) | None | — |
| `src/ui/` (all) | None | — |

### `packages/`

| Package | Has Tests | What's Covered |
|---|---|---|
| `packages/shared` | None | — |
| `packages/validator-sdk` | None | — |
| `packages/validators/code/eslint` | None | — |
| `packages/validators/code/claude` | None | — |
| `packages/validators/code/typescript-validator` | None | — |
| `packages/validators/code/tree-sitter-validator` | None | — |
| `packages/validators/code/dependency-cruiser-validator` | None | — |

---

## 4. Findings

---

### [P0] — CI Test Pipeline Is Entirely Broken
**File**: `.github/workflows/ci.yml`
**Category**: Testing

**Finding**: Every CI test job calls scripts that do not exist: `test:unit`, `test:integration`, `test:api`, `test:e2e`, `test:performance`. The package `packages/validators/multi-llm-ensemble` referenced in the matrix does not exist. The Postman collection at `tests/postman/api-collection.json` does not exist. Every CI test job will fail at script invocation before running a single test.

**Impact**: The CI pipeline provides zero enforcement. PRs can merge code that breaks any functionality. The pipeline is a facade that creates a false sense of safety.

**Fix**: Either implement all referenced scripts and packages, or replace the CI workflow with scripts that match what actually exists. Minimum viable fix: replace all non-existent script calls with the actual commands (`jest` in `apps/api`, and the two TypeScript test files in `extensions/vscode`) and remove jobs for which no tests exist.

---

### [P0] — No Tests for Auth, JWT Verification, or RBAC
**File**: `apps/api/src/middleware/auth.ts`, `apps/api/src/routes/auth.ts`
**Category**: Security / Testing

**Finding**: The JWT authentication middleware, login/register/refresh routes, admin-only guards, and plan-based access checks have zero test coverage. No test verifies that a missing token returns 401, an expired token returns 401, a tampered token is rejected, or that an unprivileged user cannot reach admin routes.

**Impact**: Auth regressions cannot be caught by automated testing. A refactor of the JWT middleware or a library upgrade could silently break all authentication.

**Fix**: Add integration tests for auth routes and middleware using a test JWT secret. Cover: no token, expired token, wrong signature, valid token, admin-only route with non-admin token. Use `supertest` against the Express app without starting a real server.

---

### [P1] — No Tests for Primary Validation API Route
**File**: `apps/api/src/routes/validate.ts`
**Category**: Testing / API

**Finding**: The `/validate/sync` and `/validate` endpoints — the core product feature — have no route-level tests. The three existing API test files test internal orchestrator internals (compiled `dist/`) but never send an HTTP request to the validation endpoint.

**Impact**: Breaking changes to the validation route (request schema, response shape, error handling, credit deduction) are invisible to automated tests. The manual E2E script partially covers this but is non-portable and not integrated into CI.

**Fix**: Add `supertest`-based integration tests for `POST /api/v1/validate/sync` covering: valid request with mocked validators, missing required fields, invalid file content, exhausted credits, rate limiting.

---

### [P1] — Worker App Has Zero Tests (Empty `__tests__` Directory)
**File**: `apps/worker/src/__tests__/` (empty), `apps/worker/jest.config.js`
**Category**: Testing

**Finding**: The BullMQ worker (`apps/worker/src/worker.ts`) has a jest config pointing to an empty directory. Running `npm test` in the worker package produces zero test suites. The worker handles job processing, retry logic, dead-letter handling, and Redis queue interaction — none of this is tested.

**Impact**: Worker job failures, queue poisoning, unhandled promise rejections, and retry storms are undetectable.

**Fix**: Add unit tests for the worker's job handler functions with mocked BullMQ and Redis clients. Add at least one integration test that enqueues a job and asserts it completes or fails gracefully.

---

### [P1] — Dashboard Has Zero Tests
**File**: `apps/dashboard/src/` (all pages and components)
**Category**: Testing

**Finding**: The Next.js dashboard has 15+ pages (login, register, admin, usage, settings, payment callback, etc.) and zero test files. No component tests, no page tests, no API route handler tests.

**Impact**: UI regressions, broken auth flows, and broken billing pages cannot be detected.

**Fix**: At minimum, add React Testing Library unit tests for critical components (login form, validation results display, billing page). Add a Playwright or Cypress smoke test for the login → dashboard flow.

---

### [P1] — Packages `shared`, `validator-sdk`, and all `validators/*` Have Zero Tests
**File**: `packages/shared/`, `packages/validator-sdk/`, `packages/validators/`
**Category**: Testing

**Finding**: All shared packages — which are imported by every other app — have no test scripts and no test files. The validator SDK's `baseValidator`, plugin manager, and registry are untested. Individual validators (ESLint, Claude, TypeScript, tree-sitter, dependency-cruiser) have no unit tests.

**Impact**: A bug in the validator SDK base class or a shared utility will silently affect all validators. There is no way to verify that a new validator conforms to the plugin contract without running the full API.

**Fix**: Add unit tests for `packages/validator-sdk` covering the `BaseValidator` contract. Add at minimum one test per validator package verifying it produces correctly-shaped `ValidationResult` objects for known input.

---

### [P1] — No Tests for Credit/Billing System
**File**: `apps/api/src/services/CreditService.ts`, `apps/api/src/models/Credit.ts`, `apps/api/src/services/billingService.ts`
**Category**: Testing / DataIntegrity

**Finding**: Credit deduction, refund, threshold checks, and PesaPal payment integration have zero test coverage.

**Impact**: Credit accounting bugs — double-spending, negative balances, refund failures — are undetectable. A refactor to credit logic could ship silently broken billing.

**Fix**: Add unit tests with mocked MongoDB for `CreditService` covering: deduct sufficient credits, reject insufficient credits, refund on validation failure, concurrent deduction idempotency.

---

### [P1] — No E2E Test for Primary Validation Workflow in CI
**File**: All
**Category**: Testing

**Finding**: The only E2E coverage is `test-e2e-autofix.mjs` which is a manually-run script with hardcoded machine paths and credentials, covering autofix only. The core validation workflow (extension sends code → API validates → diagnostics appear in editor) has no automated E2E test at all.

**Impact**: The primary user-facing workflow can break entirely without any test catching it.

**Fix**: Create a portable E2E test (using Playwright or `supertest` + mocked validators) that covers: authenticate, submit code for validation, receive diagnostic results, apply a quick fix. Parameterize paths and credentials via environment variables.

---

### [P1] — Extension Test Files Cannot Be Executed (No Jest Config or Test Script)
**File**: `extensions/vscode/src/incremental/__tests__/diffAnalyzer.test.ts`, `extensions/vscode/src/quickFix/__tests__/quickFixProvider.test.ts`
**Category**: Testing

**Finding**: Two well-written test files exist in the VSCode extension, but the `extensions/vscode/package.json` has no `test` script and no `jest.config.*` file. The CI job references `npm run test:e2e --workspace=extensions/vscode` which does not exist. These tests are permanently dead — they can never run in CI.

**Impact**: The tests provide no protection because they never execute.

**Fix**: Add `"jest"` and `"ts-jest"` as devDependencies in `extensions/vscode/package.json`. Add a `jest.config.ts` with `testMatch: ['**/__tests__/**/*.test.ts']` and `moduleNameMapper` for the `vscode` module. Add `"test": "jest"` to the `scripts` section. Update CI to call `npm run test` instead of `npm run test:e2e`.

---

### [P1] — GitHub PR Review Integration Has No Tests
**File**: `apps/api/src/integrations/github-pr-review/`
**Category**: Testing / Integration

**Finding**: The PR review pipeline (`pr-review-pipeline.ts`), webhook router (`webhook-router.ts`), diff extractor, and GitHub client have zero test coverage. This is an externally-facing integration that processes GitHub webhook payloads.

**Impact**: Webhook payload parsing bugs, incorrect diff extraction, or broken comment posting will not be caught. Security vulnerabilities in webhook signature verification are undetected.

**Fix**: Add unit tests with mocked `@octokit` for the GitHub client. Add tests for webhook signature verification with valid and tampered payloads. Add integration tests for the PR pipeline with fixture diff data.

---

### [P2] — `comprehensiveValidation.test.js` Depends on a Build Artifact and External Fixture File
**File**: `apps/api/__tests__/comprehensiveValidation.test.js`
**Category**: Testing

**Finding**: The test requires `../dist/validators` and `../dist/orchestrator/runner` (compiled output), meaning it breaks if `npm run build` has not been run. The `api` package `test` script is `npm run build && jest`, which mitigates this but adds significant CI time. Additionally, the test reads `test-comprehensive-errors.ts` from a path two levels up (`../../test-comprehensive-errors.ts`) relative to the test file, which assumes a specific repository layout.

**Impact**: Tests are fragile and slow to run. A missing build or missing fixture file causes the entire test suite to fail with an unhelpful filesystem error.

**Fix**: Refactor tests to import source TypeScript directly (using `ts-jest` or `ts-node`). Inline the test fixture content as a string literal rather than reading from disk.

---

### [P2] — E2E Script Has Hardcoded Credentials and Machine Paths
**File**: `apps/api/test-e2e-autofix.mjs`
**Category**: Security / Testing

**Finding**: Lines 51–52 contain `email: 'jomodes777@gmail.com', password: 'password'` and line 14 hardcodes `const TEST_REPO = 'C:\\Users\\USER\\Downloads\\New folder\\test-full-repo'`.

**Impact**: Credentials committed to source control. Script is completely non-portable across team members or CI environments.

**Fix**: Replace with environment variable reads (`process.env.TEST_EMAIL`, `process.env.TEST_PASSWORD`, `process.env.TEST_REPO`). Add a `.env.test.example` file documenting required variables.

---

### [P2] — `apps/api/__tests__/test.js` Is a Fixture, Not a Test, but Jest Will Try to Run It
**File**: `apps/api/__tests__/test.js`
**Category**: Testing

**Finding**: The file `test.js` inside `__tests__/` contains only deliberate code violations for use as a validator fixture. It has no `describe`/`test`/`expect` blocks. Jest's default glob `**/__tests__/**/*.js` will pick it up and attempt to execute it, producing an empty test suite warning or, if the code throws at module level (e.g., `MAX = 20` with `const MAX`), a test run failure.

**Impact**: Noise in test output; potential test run failure.

**Fix**: Move fixture files to a separate `__fixtures__/` directory. Rename `test.js` to `errors-fixture.js` and update the reference in `comprehensiveValidation.test.js`.

---

### [P2] — `quickFixProvider.test.ts` Has an Unimplemented Assertion
**File**: `extensions/vscode/src/quickFix/__tests__/quickFixProvider.test.ts:310`
**Category**: Testing

**Finding**: The "apply fixes in reverse order" test (line 277) asserts `result.success === true` and `result.applied === 3` but the comment on line 309 reads "Would need to inspect the order of edits added to WorkspaceEdit" — the ordering assertion is never made. The test passes whether fixes are sorted or not.

**Impact**: The reverse-order application guarantee — critical for preventing position shifts during batch edits — is not actually verified.

**Fix**: Capture the sequence of `WorkspaceEdit.replace` calls using a Jest mock spy and assert they were called in descending line-number order.

---

## 5. Summary Table

| Severity | Count | Findings |
|---|---|---|
| P0 | 2 | CI pipeline entirely broken; auth/RBAC has zero tests |
| P1 | 7 | No route tests; empty worker tests; zero dashboard tests; packages untested; no credit/billing tests; no E2E in CI; extension tests unexecutable; no PR review integration tests |
| P2 | 4 | Brittle build-artifact dependency; hardcoded credentials; fixture in test dir; unimplemented assertion |

## 6. Estimated Real Test Coverage (by Lines of Product Code)

| App/Package | Estimated Coverage |
|---|---|
| `apps/api` — orchestrator/reasoner | ~15% |
| `apps/api` — routes | 0% |
| `apps/api` — middleware | 0% |
| `apps/api` — services | 0% |
| `apps/api` — models | 0% |
| `apps/api` — integrations | 0% |
| `apps/worker` | 0% |
| `apps/dashboard` | 0% |
| `extensions/vscode` — incremental/quickFix | ~20% |
| `extensions/vscode` — auth/client/providers | 0% |
| `packages/shared` | 0% |
| `packages/validator-sdk` | 0% |
| `packages/validators/*` | 0% |
| **Overall estimated** | **< 3%** |
