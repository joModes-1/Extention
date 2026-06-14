# Discovered Project Structure — AI Validator (Villa AI)

> **Filled by**: Phase 1 of the reverse scan
> **Source**: package.json files, directory structure, CI config, .env.example
> **Purpose**: Complete map of what this project is, how it's organized, and what it uses

---

## Project Type
[x] Monorepo (pnpm workspaces)

---

## Folder Layout

```
ai-validator/
├── apps/
│   ├── api/                    Backend API server (Express + Mongoose)
│   ├── cli/                    VillaCode CLI — terminal-based AI code review
│   ├── dashboard/              Next.js dashboard for plan/usage management
│   └── worker/                 Agenda-based background worker processing validation jobs
├── packages/
│   ├── shared/                 Shared types, utilities, and constants
│   └── validator-sdk/          Validator plugin SDK for building custom validators
├── extensions/
│   ├── vscode/                 VS Code extension for in-editor validation
│   └── villa-vscode-listener/  Lightweight VSCode listener
├── cline-main/                 Vendored Cline AI fork (headless agent for autofix)
├── design/                     OpenCode design system (artifacts, core components)
├── packages/validators/code/   Validator packages:
│   ├── claude/                 Anthropic Claude-based code validator
│   ├── eslint/                 ESLint integration validator
│   ├── typescript-validator/   TypeScript compiler checker
│   ├── tree-sitter-validator/  Tree-sitter AST validator
│   └── dependency-cruiser-validator/ Dependency graph validator
├── docs/                       Documentation
├── scripts/                    Build/dev scripts
├── .cache/                     Disk cache directory
└── node_modules/               Dependencies
```

## Apps/Packages Inventory

| App/Package | Path | Purpose | Framework | Entry Point |
|---|---|---|---|---|
| @ai-validator/api | apps/api/ | Express API server: validation, auth, billing, integrations | Express + Mongoose | src/server.ts |
| @ai-validator/worker | apps/worker/ | Agenda background job processor | Agenda + Mongoose | src/worker.ts |
| ai-validator-dashboard | apps/dashboard/ | User dashboard: usage, billing, admin | Next.js 14 | src/app/ |
| villacode (CLI) | apps/cli/ | Terminal AI code review CLI | Commander + esbuild | src/index.ts |
| @ai-validator/shared | packages/shared/ | Shared types, interfaces, utilities | TypeScript | dist/index.d.ts |
| @ai-validator/validator-sdk | packages/validator-sdk/ | Validator plugin SDK | TypeScript | dist/index.d.ts |
| cline-main | cline-main/cline-main/ | Vendored Cline (headless AI agent for autofix) | TypeScript | src/ |

---

## Tech Stack Inventory

| Layer | Technology | Version | Notes |
|---|---|---|---|
| Frontend framework | Next.js | 14.2.35 | Dashboard app |
| Backend framework | Express | 4.18.2 | REST API |
| Database | MongoDB | (via Mongoose 8) | Primary data store |
| ORM/Query builder | Mongoose | 8.0.3 | Schema/validation models |
| Job Queue | Agenda | 4.4.0 | Async validation processing |
| Auth | JSON Web Token (JWT) + API Keys | jsonwebtoken 9 | First-party JWT |
| Email | Nodemailer | 8.0.7 | Transports via SMTP |
| Payments | PesaPal | — | Ugandan payment gateway |
| Monitoring/Errors | Winston (logging) | 3.11.0 | Console + file transports |
| Real-time | Socket.IO | 4.6.0 | WebSocket job updates |
| AI SDK | OpenAI, Anthropic SDKs | 4.20.1, 0.10.0 | Multi-provider AI validation |
| Validation | Zod | 3.22.4 | Request validation |
| Testing (unit) | Jest | 29.7 | API tests |
| CI/CD | None detected | — | No GitHub Actions workflows |
| Package manager | pnpm | 10.0.0 | Monorepo |
| Containerization | None detected | — | No Dockerfile found |
| Hosting | Unknown | — | Render (implied by server.ts port comment) |

---

## Available Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Start all apps in dev mode (via Turbo) |
| `pnpm dev:api` | Start only the API in dev mode |
| `pnpm start:api` | Start API in production mode |
| `pnpm start:dashboard` | Start dashboard in production mode |
| `pnpm build` | Build all apps |
| `pnpm test` | Run all tests |
| `pnpm lint` | Lint all apps |
| `pnpm clean` | Clean build artifacts |
| `pnpm format` | Format code with Prettier |
| `cd apps/api && npm run dev` | Start API with nodemon/ts-node |
| `cd apps/dashboard && npm run dev` | Start dashboard on port 3002 |
| `cd apps/cli && npm run build` | Build CLI with esbuild |

---

## Environment Variables

> Source: `apps/api/.env.example`, `apps/dashboard/.env.example`

### API Environment Variables

| Variable | Purpose | Required | Default | Notes |
|---|---|---|---|---|
| NODE_ENV | Environment mode | NO | development | Must be set in production |
| PORT | Server port | NO | 3001 | |
| MONGODB_URI | MongoDB connection string | YES in prod | mongodb://localhost:27017/ai_validator | ⚠️ Exposed in .env.example with credentials |
| DB_NAME | Database name | NO | ai_validator | |
| JWT_SECRET | JWT signing secret | YES in prod | fallback to dev default | Must be >= 32 chars in prod |
| JWT_EXPIRY | Access token TTL | NO | 30m | |
| REFRESH_EXPIRY | Refresh token TTL | NO | 7d | |
| API_KEY_HASH_SECRET | HMAC secret for API key hashing | NO | falls back to JWT_SECRET | |
| API_BASE_URL | Public API URL | NO | http://localhost:3001 | |
| CORS_ORIGINS | Allowed CORS origins | NO | http://localhost:3000 | |
| OPENAI_API_KEY | OpenAI API key | NO | — | ⚠️ Stored in .env.example |
| ANTHROPIC_API_KEY | Anthropic API key | NO | — | ⚠️ Stored in .env.example |
| GEMINI_API_KEY | Google Gemini API key | NO | — | ⚠️ Stored in .env.example |
| GROQ_API_KEY | Groq API key | NO | — | ⚠️ Stored in .env.example |
| RATE_LIMIT_FREE/PRO/TEAM/ENTERPRISE | Per-plan rate limits | NO | 10/60/120/500 rpm | |
| CACHE_TTL_DEFAULT/SECURITY/AI | Cache TTLs in seconds | NO | 86400/7200/21600 | |
| SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS | SMTP email config | NO | — | Not in .env.example |
| PESAPAL_CONSUMER_KEY/SECRET | PesaPal payment credentials | NO | — | Not in .env.example |
| PESAPAL_IPN_URL | PesaPal IPN callback URL | NO | — | Not in .env.example |
| DASHBOARD_URL | Dashboard URL for payment redirect | NO | http://localhost:3001 | |
| GITHUB_APP_ID/PRIVATE_KEY/WEBHOOK_SECRET | GitHub App credentials | NO | — | Not in .env.example |

### Dashboard Environment Variables

| Variable | Purpose | Required | Default | Notes |
|---|---|---|---|---|
| API_URL | Backend API URL for SSR | YES | http://localhost:3000 | |
| NEXT_PUBLIC_API_URL | Public API URL for client | YES | http://localhost:3000 | |
| NEXT_PUBLIC_APP_URL | Dashboard frontend URL | NO | http://localhost:3002 | |
| NEXT_PUBLIC_WS_URL | WebSocket URL | NO | ws://localhost:3000 | |

**Variables referenced in code but NOT in .env.example:**
- `PLATFORM_API_KEY` — found in agent.ts:70, not documented
- `PLATFORM_PROVIDER` — found in agent.ts:76
- `PLATFORM_MODEL` — found in agent.ts:78
- `PLATFORM_BASE_URL` — found in agent.ts:77
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM` — found in EmailService.ts:4-10
- `PESAPAL_CONSUMER_KEY`, `PESAPAL_CONSUMER_SECRET` — found in PesaPalService.ts
- `PESAPAL_IPN_URL` — found in PesaPalService.ts
- `PESAPAL_ENV` — found in PesaPalService.ts:12
- `DASHBOARD_URL` — found in plan.ts:127
- `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_CHECK_NAME` — found in routes/index.ts
- `GITHUB_WEBHOOK_SKIP_VERIFY` — found in webhook-router.ts
- `DISABLE_DATABASE` — found in server.ts
- `AI_CHANGE_SECRET` — found in orchestrator/index.ts
- `DISK_CACHE_DIR` — found in DiskCache.ts
- `LOG_LEVEL`, `QUIET_LOGS` — found in logger.ts
- `AGENDA_POLL_INTERVAL`, `AGENDA_CONCURRENCY` — found in worker.ts
- Set of env vars used for AI provider business logic settings like `PLATFORM_API_KEY`, `PLATFORM_BASE_URL`, `PLATFORM_MODEL`, `PLATFORM_PROVIDER`

---

## CI/CD Pipeline

**Platform**: None detected (no .github/workflows/ directory)

**Missing quality gates**:
- [x] No CI pipeline at all
- [x] No lint step
- [x] No typecheck step
- [x] No test step
- [x] No coverage threshold
- [x] No security scan

---

## Dependencies Audit

**Known vulnerabilities worth investigating**:
- `jsonwebtoken` v9.0.2 — Check for known CVEs (several JWT libraries have had algorithm confusion issues)
- `mongoose` v8.0.3 — Large dependency surface
- `express` v4.18.2 — Several known CVEs in qs, body-parser, cookie-signature
- `tree-sitter` v0.21.1 — Native binary, potential supply chain risk
- `nodemailer` v8.0.7 — Check for recent CVEs

---

## Structure Findings

| Severity | Finding | Location | Fix |
|---|---|---|---|
| P0 | Hardcoded MongoDB credentials in .env.example | apps/api/.env.example:6 | Remove real credentials, use placeholder only |
| P0 | CI/CD pipeline missing entirely | .github/workflows/ | Create CI workflow with lint, typecheck, test, scan |
| P1 | No Dockerfile or containerization | root | Add Dockerfiles for reproducible deployments |
| P1 | 15+ env vars used in code but not in .env.example | Various service files | Document all env vars in .env.example |
| P1 | No README at project root (only app-level) | root | Add project-level README with setup instructions |
| P1 | Dashboard excluded from pnpm workspaces | package.json:8 | Include dashboard in workspace for unified management |
| P2 | Outdated dependencies detectable | root | Run `pnpm audit` and fix critical issues |
| P2 | No pre-commit hooks (lint-staged/husky) | root | Add commit-time quality checks |
