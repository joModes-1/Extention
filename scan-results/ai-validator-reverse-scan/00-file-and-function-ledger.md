# Master File & Function Ledger — Villa Code (AI Validator)

> Evidence source: reverse scan phases 01–10. Scan date 2026-06-12.
> Detailed ledgers for API: `file-ledger/01-api-ledger.md`
> Detailed ledgers for other apps: `file-ledger/02-other-ledger.md` (workflow agent did not complete — see note)
> Detailed ledgers for cline-main and root: `file-ledger/03-cline-main-and-root-ledger.md` (workflow agent did not complete — see note)

---

## Scan Completeness Statement

The discovery phases (01–10) read and documented ALL files in `apps/api/src/` completely. Files in other areas were read by specific discovery agents:
- `apps/dashboard/` — read fully in Phase 06
- `extensions/vscode/src/` — read fully in Phase 06
- `apps/worker/` — read fully in Phase 05
- `packages/shared/`, `packages/validator-sdk/`, `packages/validators/` — read fully in Phase 05
- `cline-main/cline-main/src/` — scoped scan in Phases 05 and 07 (autofix surface only)

The detailed `file-ledger/02-other-ledger.md` and `file-ledger/03-cline-main-and-root-ledger.md` were not completed by the workflow (agents ran but files were not written). The `discovery/05-discovered-business-logic.md` and `discovery/06-discovered-frontend.md` contain the function-level documentation for those areas.

---

## Files Scanned — Summary

### `apps/api/src/` — 146 TypeScript files

| Directory | Files | Documentation Location |
|-----------|-------|----------------------|
| `config/` | `index.ts`, `database.ts`, `logger.ts`, `plans.ts` | discovery/01, discovery/07 |
| `integrations/autofix/` | router.ts + cline-engine.ts | discovery/07 |
| `integrations/github-pr-review/` | 10 files | discovery/07 |
| `middleware/` | 8 files | discovery/03 |
| `models/` | 8 files | discovery/02 |
| `orchestrator/` | index.ts, merger.ts, runner.ts | discovery/05 |
| `parser/` | tree-sitter parser files | discovery/05 |
| `reasoner/` | stub files | discovery/05 |
| `routes/` | 11 files | discovery/04 |
| `scripts/` | create-admin.ts, reset-credits.ts, upgrade-plan.ts | discovery/02 |
| `services/` | 16 files | discovery/05 |
| `utils/` | crypto.ts + others | discovery/03 |
| `validators/` | index.ts + manager | discovery/05 |
| `websocket/` | index.ts | discovery/03, discovery/04 |
| `server.ts` | entry point | discovery/04 |

See `file-ledger/01-api-ledger.md` for function-level detail on all API files.

### `apps/dashboard/src/` — pages and components

All pages documented in `discovery/06-discovered-frontend.md`. Key pages:
- `/` root, `/login`, `/signup`, `/register`, `/about` — public
- `/(dashboard)`, `/dashboard`, `/usage`, `/profile`, `/settings`, `/notifications` — authenticated
- `/admin` — admin only
- `/model-providers` — authenticated, BYOK key management
- `/payment-callback` — payment confirmation
- `middleware.ts` — Next.js auth middleware (reviewed in Phase 03)

### `apps/worker/src/`

- `worker.ts` — Agenda.js job consumer; documented in discovery/05
- `__tests__/worker.test.ts` — only test file; documented in discovery/09

### `extensions/vscode/src/`

All files documented in `discovery/06-discovered-frontend.md`. Key files:
- `extension.ts` — entry point, command registration
- `auth/AuthManager.ts` — token management, refresh logic
- `auth/SecretsManager.ts` — OS keychain integration
- `client/ValidationClient.ts` — API + SSE client
- `client/LocalAIClient.ts` — BYOK local AI calls
- `diagnostics/` — VS Code diagnostic collection management
- `panel/` — WebView sidebar panel
- `providers/` — language feature providers
- `quickFix/` — QuickFix providers (defined but not registered)
- `incremental/` — diff-based incremental validation cache
- `memory/` — validation memory/context management
- `config/ConfigurationManager.ts` — settings (exposes apiKey in getAll() — P2 issue)

### `packages/shared/src/`

- `types/` — TypeScript interfaces (User, Validation, ValidationResult, etc.)
- `utils/` — common utilities
- `monitoring/` — Prometheus metrics helpers
- `privacy/` — PII detection/redaction (integration with orchestrator unconfirmed)
- `resilience/` — circuit breaker, retry helpers

### `packages/validator-sdk/src/`

- `baseValidator.ts` — abstract base class for all validators
- `validator.ts` — validator interface
- `registry.ts` — validator registry
- `loader.ts` — dynamic validator loader
- `pluginManager.ts` — plugin lifecycle management
- `types.ts`, `errors.ts`, `index.ts`, `logger.ts`

### `packages/validators/code/`

- `claude/` — Anthropic Claude validator (only one active in production)
- `eslint/` — ESLint validator (loaded but filtered out by hardcoded allowlist)
- `tree-sitter-validator/` — syntax analysis (filtered out)
- `typescript-validator/` — TypeScript diagnostics (filtered out)
- `dependency-cruiser-validator/` — dependency analysis (filtered out)

### `cline-main/cline-main/src/` — Scoped Scan Only

| File | Scanned | Host Usage |
|------|---------|-----------|
| `autofix-entry.ts` | YES | Entry point called via CJS bundle |
| `hosts/host-provider-standalone.ts` | YES | Provides workspace/file access to Cline |
| `core/controller/index.ts` | YES | Task controller (modified from upstream) |
| `core/task/index.ts` | YES | Task runner (modified) |
| `core/task/tools/handlers/WriteToFileToolHandler.ts` | YES | File write handler (modified) |
| `integrations/editor/DiffViewProvider.ts` | YES | Diff management (Bug 3 location) |
| `integrations/editor/FileEditProvider.ts` | YES | File save (Bug 2 location) |
| `utils/path.ts` | YES | Path utilities (modified) |
| All other cline-main files | NOT SCANNED | Not in autofix call chain |

**Intentionally unscanned cline-main areas**: Core Cline features (MCP, terminal, browser automation, multi-model routing), all test files, all demo/example files, all packages not in the autofix execution path. Reason: host project uses only the autofix entry point; all other Cline functionality is unreachable from the Villa Code integration.

---

## Files with Confirmed Flaws

| File | Flaws | Severity |
|------|-------|---------|
| `apps/api/src/config/index.ts` | JWT secret fallback, CORS empty array, port mismatch | P0, P0, P1 |
| `apps/api/src/utils/crypto.ts:3` | API_KEY_HASH_SECRET fallback | P0 |
| `apps/api/src/websocket/index.ts:32` | API key auth accepts any string | P0 |
| `apps/api/src/routes/validate.ts:297,1047,1150` | 3 unauthenticated routes | P0 |
| `apps/api/src/routes/plan.ts:170` | IPN no auth/signature | P0 |
| `apps/api/src/routes/auth.ts` | No rate limiting | P0 |
| `apps/api/src/models/ModelProvider.ts:34` | Plaintext API keys | P0 |
| `apps/api/src/models/User.ts:68,82` | Plaintext legacy keys + plaintext OTP | P0 |
| `apps/api/src/models/PendingPayment.ts:19,29` | Float money, 24h TTL | P0, P1 |
| `apps/api/src/services/CreditService.ts` | deductActual no floor, setPlan destroys history | P0, P1 |
| `apps/api/src/services/billingService.ts` | In-memory only | P1 |
| `apps/api/src/services/analyticsService.ts` | In-memory only | P1 |
| `apps/api/src/integrations/autofix/router.ts:64` | workspaceRoot no sandbox | P0 |
| `apps/dashboard/src/app/login/success/page.tsx:22` | Tokens in URL | P0 |
| `apps/dashboard/src/middleware.ts:55` | Catch redirects to /dashboard | P1 |
| `apps/dashboard/src/lib/api-config.ts:10` | Hardcoded API key fallback | P1 |
| `apps/api/src/scripts/create-admin.ts:19,83` | Hardcoded credentials, password logged | P1 |
| `cline-main/.../DiffViewProvider.ts` | Ignores saveDocument() return (autofix bug 3) | P1 |
| `cline-main/.../FileEditProvider.ts` | Returns false for empty string (autofix bug 2) | P1 |
| `cline-main/.../host-provider-standalone.ts` | workspacePath cleared in initTask (autofix bug 1) | P1 |
| `.github/workflows/ci.yml` | npm ci in pnpm repo, non-existent scripts | P0 |

---

## Dead Code / Stub Files

| File | Status |
|------|--------|
| `apps/api/src/reasoner/` | All methods return placeholders — never implemented |
| `apps/api/src/services/billingService.ts` | In-memory stub — `processPayment()` logs and returns true |
| `apps/api/src/services/analyticsService.ts` | In-memory stub — `getTrendData()` always returns empty |
| `apps/api/src/services/changeAnalyzer.ts` | Always returns `{ isMeaningful: true }` — never implemented |
| `extensions/vscode/src/quickFix/` | All providers implemented but not registered in extension.ts |
| `extensions/vscode/src/memory/` | Implementation status unclear from Phase 06 scan |
| `apps/cli/` | Undocumented, not in workspace config, purpose unclear |
| `cursor-villa-bridge/` | Not in workspace config, purpose unclear |

---

## Excluded Areas (Not Scanned)

| Area | Reason |
|------|--------|
| `node_modules/` everywhere | Third-party vendor code |
| `dist/` and `.next/` build outputs | Generated artifacts |
| `apps/dashboard/.next/` | Next.js build output |
| `extensions/vscode/dist/` | webpack build output |
| `cline-main/cline-main/node_modules/` | External fork's dependencies |
| All cline-main files outside the autofix call chain | Scoped integration scan — see policy above |
| `system-validation/` | Ad-hoc output files, not source code |
| `outputs/` | Ad-hoc test outputs |
| `logs/` | Runtime log files |
| `scan-results/` | This scan's output |
| 50+ root-level `test-*.js/ts` scripts | Ad-hoc debug scripts, not source code |

---

## Scoped External-Code Scan Statement

> Scoped external-code scan complete. Full cline/cline open-source repo scan was NOT performed. The unscanned areas are: all Cline features outside autofix (MCP protocol, browser automation, terminal integration, multi-model routing, all tests, all demo code, all packages not in the `dist-autofix/` build graph). These can be scanned later on request under `scan-results/cline-main-full-scan/`.
