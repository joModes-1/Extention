# 01 — Discovered Project Structure & Tech Stack

> Generated: 2026-06-12  
> Scanner: Senior Architect Reverse-Scan, Phase 1  
> Branch: extension-upgrade  
> Root: `C:\Users\USER\Downloads\New folder\Extention-master`

---

## 1. Project Type and Overview

**Villa Code** (package name `ai-validator`, marketplace name `villa-code`) is a privacy-focused, AI-powered code review platform. It surfaces as:

- A **VS Code sidebar extension** ("Villa Code: AI Code Review", publisher `ai-validator`, version `1.1.6`)
- An **Express.js HTTP + WebSocket API** (`apps/api`) that runs AI validation
- An **Agenda.js worker** (`apps/worker`) that processes async validation jobs from a MongoDB queue
- A **Next.js dashboard** (`apps/dashboard`) for user management, billing, and analytics

The public-facing product name is **Villa Code**. The internal monorepo package scope is `@ai-validator/*`.

The project is a **pnpm monorepo** orchestrated by **Turborepo**. There is also a full clone of the upstream **Cline** VS Code extension (`cline-main/cline-main/`) that has been forked and modified to provide an autofix engine.

Production is hosted on **Render.com** (API + workers) and **Netlify** (dashboard). The production API URL hardcoded in the extension is `https://extention-4ky7.onrender.com`; the dashboard is `https://villacode.site`.

---

## 2. Complete Directory Tree

### Top-Level

```
Extention-master/
├── apps/
│   ├── api/                      Express API server
│   ├── cli/                      CLI tool (Cline-derived, dist only)
│   ├── dashboard/                Next.js dashboard
│   └── worker/                   Agenda.js job worker
├── cline-main/
│   └── cline-main/               Full fork of cline/cline@3.74.0
├── cursor-villa-bridge/          (unexamined, not in workspace config)
├── design/                       Design assets
├── docs/
│   └── architecture.md
├── extensions/
│   ├── vscode/                   VS Code extension (primary)
│   ├── villa-vscode-listener/    (listener helper, not in workspace config)
│   └── [13 committed .vsix files] villa-code-1.1.3.vsix … villa-code-1.6.2.vsix
├── monitoring/
│   ├── prometheus.yml
│   └── alerts/
│       └── application.yml
├── packages/
│   ├── shared/                   Shared types/utils/privacy/resilience
│   ├── validator-sdk/            Plugin SDK interfaces
│   └── validators/
│       ├── code/
│       │   ├── claude/
│       │   ├── dependency-cruiser-validator/
│       │   ├── eslint/
│       │   ├── tree-sitter-validator/
│       │   └── typescript-validator/
│       └── utils/
├── scripts/
│   ├── link-workspaces.js
│   └── run-agenda-smoke.js
├── scan-results/                 Reverse-scan output (this file)
├── system-validation/            Ad-hoc validation output
├── outputs/                      Ad-hoc test output
├── logs/                         Winston log files (committed)
├── ecosystem.config.js           PM2 process manager config
├── railway.toml                  Railway.app deploy config
├── render.yaml                   Render.com deploy config
├── netlify.toml                  Netlify deploy config
├── vercel.json                   Vercel build config (minimal)
├── turbo.json                    Turborepo pipeline config
├── pnpm-workspace.yaml           pnpm workspace definition
├── package.json                  Root package (private)
├── eslint.config.js
├── VILLA_ARCHITECTURE.md         Authoritative architecture doc
├── SETUP_GUIDE.md
├── README.md
└── [50+ test-*.js/ts files]      Ad-hoc test scripts at root
```

### `apps/api/src/`

```
apps/api/src/
├── config/
│   ├── index.ts          App config object (reads all env vars)
│   ├── database.ts       Mongoose connect/disconnect
│   ├── logger.ts         Winston logger
│   └── plans.ts          Plan limits and billing config
├── integrations/
│   ├── autofix/          Autofix engine integration (router + service)
│   └── github-pr-review/ GitHub PR review integration
├── middleware/
│   ├── abuseProtection.ts
│   ├── auth.ts
│   ├── creditCheck.ts
│   ├── errorHandler.ts
│   ├── quotaCheck.ts
│   ├── rateLimit.ts
│   ├── rateLimiter.ts
│   └── validation.ts
├── models/
│   ├── Credit.ts
│   ├── DeviceFingerprint.ts
│   ├── Feedback.ts
│   ├── ModelProvider.ts
│   ├── PendingPayment.ts
│   ├── User.ts
│   ├── Validation.ts
│   └── ValidationResult.ts
├── orchestrator/
│   ├── index.ts          Main orchestration entry
│   ├── merger.ts         Result merging logic
│   └── runner.ts         Per-validator runner
├── parser/
├── reasoner/
├── routes/
│   ├── admin.ts
│   ├── agent.ts
│   ├── auth.ts
│   ├── feedback.ts
│   ├── health.ts
│   ├── index.ts
│   ├── modelProviders.ts
│   ├── plan.ts
│   ├── usage.ts
│   └── validate.ts
├── scripts/
│   └── create-admin.ts
├── services/
│   ├── AbuseProtectionService.ts
│   ├── ChunkManager.ts
│   ├── CreditService.ts
│   ├── DiskCache.ts
│   ├── EmailService.ts
│   ├── FileDiscoveryService.ts
│   ├── PesaPalService.ts       Payment processing (PesaPal)
│   ├── QueueService.ts
│   ├── StreamingService.ts
│   ├── TokenOptimizer.ts
│   ├── UserConcurrencyService.ts
│   ├── ValidationCache.ts
│   ├── ValidationStreamManager.ts
│   ├── WorkspaceGraphManager.ts
│   ├── analyticsService.ts
│   └── billingService.ts
├── utils/
├── validators/
├── websocket/
└── server.ts             Main entry point
```

### `apps/worker/src/`

```
apps/worker/src/
└── worker.ts             Agenda job consumer (single entry)
```

### `apps/dashboard/src/app/`

```
Next.js App Router pages:
├── (dashboard)/          Authenticated dashboard shell
├── admin/
├── about/
├── api/                  Next.js API routes (proxies to backend)
├── dashboard/
├── docs/
├── health/
├── login/
├── model-providers/
├── notifications/
├── payment-callback/
├── profile/
├── register/
├── report-issue/
├── settings/
├── signup/
└── usage/
```

### `extensions/vscode/src/`

```
extensions/vscode/src/
├── auth/
│   ├── AuthManager.ts
│   └── SecretsManager.ts
├── client/
│   ├── LocalAIClient.ts
│   └── ValidationClient.ts
├── config/
├── diagnostics/
├── extension.ts          Extension activation entry
├── incremental/          ClineIncrementalValidator (diff-based cache)
├── memory/
├── panel/
├── providers/
├── quickFix/
├── types/
├── types.ts
└── ui/
```

### `cline-main/cline-main/` (forked external repo)

```
cline-main/cline-main/
├── src/
│   ├── autofix-entry.ts       Villa-specific entry — autofix coordinator
│   ├── core/
│   │   ├── controller/index.ts  (modified)
│   │   └── task/
│   │       ├── index.ts         (modified)
│   │       └── tools/handlers/WriteToFileToolHandler.ts  (modified)
│   ├── hosts/
│   │   └── host-provider-standalone.ts  (modified)
│   ├── integrations/editor/
│   │   ├── DiffViewProvider.ts  (modified)
│   │   └── FileEditProvider.ts  (modified)
│   └── utils/path.ts            (modified)
├── dist-autofix/
│   ├── autofix-entry.cjs        Built output (committed)
│   ├── autofix-entry.cjs.map
│   ├── host-provider-standalone.cjs
│   ├── host-provider-standalone.cjs.map
│   └── vscode-stub.cjs
└── package.json                 Name: claude-dev / cline v3.74.0
```

---

## 3. Complete Tech Stack with Exact Versions

### Runtime & Tooling

| Tool | Version | Source |
|------|---------|--------|
| Node.js | >=18.0.0 | root `package.json` engines |
| npm | >=9.0.0 | root `package.json` engines |
| pnpm | 10.0.0 | root `package.json` packageManager |
| TypeScript | ^5.3.0 | root / api / worker / shared / validator-sdk |
| TypeScript | 5.5.4 | dashboard (pinned separately) |
| Turborepo | ^1.13.4 | root devDependencies |

### API (`apps/api`)

| Dependency | Version |
|-----------|---------|
| express | ^4.18.2 |
| mongoose | ^8.0.3 |
| mongodb | ^5.8.0 |
| socket.io | ^4.6.0 |
| agenda | ^4.4.0 |
| jsonwebtoken | ^9.0.2 |
| bcryptjs | ^2.4.3 |
| helmet | ^7.1.0 |
| cors | ^2.8.5 |
| express-rate-limit | ^7.1.5 |
| express-validator | ^7.0.1 |
| compression | ^1.7.4 |
| morgan | ^1.10.0 |
| winston | ^3.11.0 |
| zod | ^3.22.4 |
| @anthropic-ai/sdk | ^0.10.0 |
| @google-cloud/aiplatform | ^3.10.0 |
| openai | ^4.20.1 |
| axios | ^1.6.2 |
| nodemailer | ^8.0.7 |
| dotenv | ^16.3.1 |
| chokidar | ^5.0.0 |

Note: Root `package.json` also declares `@anthropic-ai/sdk@^0.39.0` and `openai@^4.104.0` at workspace root — version conflict with api's pinned versions.

### Worker (`apps/worker`)

| Dependency | Version |
|-----------|---------|
| agenda | ^4.4.0 |
| mongodb | ^5.8.0 |
| dotenv | ^16.3.1 |
| @ai-validator/api | workspace:* |
| @ai-validator/shared | workspace:* |
| @ai-validator/validator-sdk | workspace:* |

Note: Worker has NO direct `bullmq` or `ioredis` dependency despite README/SETUP_GUIDE referencing BullMQ. The actual queue implementation uses **Agenda.js + MongoDB**, not BullMQ + Redis.

### Dashboard (`apps/dashboard`)

| Dependency | Version |
|-----------|---------|
| next | 14.2.35 |
| react | 18.3.1 |
| react-dom | 18.3.1 |
| axios | 1.12.2 (pinned) |
| recharts | 2.12.7 |
| tailwindcss | 3.4.7 |
| lucide-react | ^1.14.0 |
| @heroicons/react | 2.2.0 |
| date-fns | 3.6.0 |
| clsx | 2.1.1 |

Note: Dashboard runs on port **3002** (not 3001 as stated in README). Next.js API routes serve as a backend proxy.

### VS Code Extension (`extensions/vscode`)

| Dependency | Version |
|-----------|---------|
| vscode engine | ^1.75.0 |
| axios | ^1.6.2 |
| socket.io-client | ^4.6.0 |
| eventsource | ^2.0.2 |
| diff | ^8.0.2 |
| webpack | ^5.89.0 |
| @vscode/vsce | ^3.7.1 |

### Shared Package (`packages/shared`)

| Dependency | Version |
|-----------|---------|
| zod | ^3.22.4 |

Exports: `./types`, `./utils`, `./monitoring`, `./privacy`, `./resilience`

### Root Workspace Dependencies

| Dependency | Version | Purpose |
|-----------|---------|---------|
| @anthropic-ai/sdk | ^0.39.0 | Root-level AI SDK |
| openai | ^4.104.0 | Root-level OpenAI SDK |
| jsonwebtoken | ^9.0.2 | JWT |
| tree-sitter | ^0.21.1 | Code parsing |
| tree-sitter-javascript | ^0.21.0 | JS grammar |
| tree-sitter-typescript | ^0.23.0 | TS grammar |
| dependency-cruiser | ^17.3.7 | Dependency analysis |
| ts-morph | ^27.0.2 | AST manipulation |
| ajv | ^8.17.1 | JSON schema validation |
| concurrently | ^8.2.2 | Parallel process runner |

### Cline Fork (`cline-main/cline-main`)

| Key Dependency | Version |
|---------------|---------|
| @anthropic-ai/sdk | ^0.37.0 |
| openai | ^6.21.0 |
| @modelcontextprotocol/sdk | ^1.25.1 |
| @google/genai | ^1.30.0 |
| @aws-sdk/client-bedrock-runtime | ^3.922.0 |
| zod | ^3.24.2 |
| better-sqlite3 | ^12.4.1 |

---

## 4. All Apps and Packages — Purpose and Entry Points

### `apps/api` — Express API Server

- **Purpose**: HTTP API gateway, WebSocket hub, job enqueuer, orchestration engine
- **Entry point (dev)**: `src/server.ts` via `nodemon --watch src --exec ts-node src/server.ts`
- **Entry point (prod)**: `dist/server.js` via `node dist/server.js`
- **Port**: 3001 (config default) — render.yaml sets `PORT=3000`
- **Key exports** (used by worker via workspace imports):
  - `@ai-validator/api` → `dist/server.js`
  - `@ai-validator/api/orchestrator` → `dist/orchestrator/index.js`
  - `@ai-validator/api/config` → `dist/config/index.js`
  - `@ai-validator/api/config/logger` → `dist/config/logger.js`
  - `@ai-validator/api/config/database` → `dist/config/database.js`
  - `@ai-validator/api/services/ValidationCache`
  - `@ai-validator/api/services/UserConcurrencyService`
  - `@ai-validator/api/services/CreditService`
  - `@ai-validator/api/services/DiskCache`
  - `@ai-validator/api/validators`
  - `@ai-validator/api/validators/manager`

### `apps/worker` — Agenda Job Worker

- **Purpose**: Consumes `ai-validation` jobs from MongoDB via Agenda.js; runs AI validation; writes results back to job document; manages per-user concurrency leases
- **Entry point (dev)**: `src/worker.ts` via `nodemon --watch src --exec ts-node src/worker.ts`
- **Entry point (prod)**: `dist/worker.js` via `node dist/worker.js`
- **Direct dependency on `@ai-validator/api`**: imports config, orchestrator, services, validators at runtime from the API workspace package — the worker is NOT self-contained

### `apps/dashboard` — Next.js Admin Dashboard

- **Purpose**: User registration/login, billing, credit balance display, usage analytics, plan management, model provider configuration
- **Entry point**: `src/app/layout.tsx` (Next.js App Router)
- **Build output**: `apps/dashboard/.next/`
- **Port**: 3002
- **Note**: Not included in root `package.json` workspaces array (explicitly excluded with `!apps/dashboard`), but IS included in `pnpm-workspace.yaml`. This is an inconsistency.

### `apps/cli` — CLI Tool

- **Purpose**: Cline CLI (derived from upstream cline/cline). Present on disk, not documented in main architecture files.
- **Entry**: `apps/cli/dist` (pre-built binaries only present)

### `extensions/vscode` — VS Code Extension

- **Purpose**: IDE sidebar, code validation trigger, inline diagnostics, auth management, BYOK key storage, client-side incremental diff cache
- **Entry point**: `dist/extension.js` (built via webpack from `src/extension.ts`)
- **Marketplace ID**: `ai-validator.villa-code`
- **Activation**: onStartupFinished + specific language IDs (TS, JS, Python, Java, C#, C++, C)
- **Key commands**: `aiValidator.login/logout`, `aiValidator.validateFile/Selection/Workspace`, `aiValidator.openPanel`, `aiValidator.configure`
- **Keyboard shortcut**: `Ctrl+Shift+V` / `Cmd+Shift+V` → validate file

### `packages/shared` — Shared Types and Utilities

- **Purpose**: Common TypeScript types, Zod schemas, monitoring utilities, privacy helpers, resilience patterns
- **Entry point**: `dist/index.js`
- **Exports**: `./types`, `./utils`, `./monitoring`, `./privacy`, `./resilience`
- **Consumers**: api, worker, dashboard (via tsconfig paths in api/worker; direct in dashboard)

### `packages/validator-sdk` — Plugin SDK

- **Purpose**: Interfaces and base classes that validator plugins implement
- **Entry point**: `dist/index.js`
- **Consumers**: api, worker

### `packages/validators/code/` — Validator Plugins

| Plugin | Path |
|--------|------|
| claude | `packages/validators/code/claude/` |
| dependency-cruiser-validator | `packages/validators/code/dependency-cruiser-validator/` |
| eslint | `packages/validators/code/eslint/` |
| tree-sitter-validator | `packages/validators/code/tree-sitter-validator/` |
| typescript-validator | `packages/validators/code/typescript-validator/` |

### `cline-main/cline-main/` — Autofix Engine (External Fork)

- **Purpose**: Provides the AI-powered autofix capability. Villa Code's `apps/api/src/integrations/autofix/` calls into this fork's compiled `dist-autofix/autofix-entry.cjs` to apply AI-suggested code fixes directly in the user's editor.
- **Identity**: Fork of `cline/cline` (Cline Bot Inc., Apache-2.0) at version **3.74.0**
- **Relationship**: Embedded as a directory within the host monorepo. Modified files tracked in git (6 modified source files on current branch). The fork compiles to `dist-autofix/` — a standalone CJS bundle that runs outside the full Cline extension context.

---

## 5. CI/CD — GitHub Actions Workflows

One workflow file found: `.github/workflows/ci.yml`

### Workflow: `CI/CD Pipeline`

**Trigger**: `push` to `main`/`develop`; `pull_request` to `main`/`develop`; `release` created

**Environment matrix**: Node 18.x, Redis 7, MongoDB 6.0

#### Jobs

| Job | Depends On | Runs When | What It Does |
|-----|-----------|-----------|--------------|
| `lint` | — | always | `npm ci` → `npm run lint` → `npm run type-check` |
| `unit-tests` | — | always | Matrix: `validator-sdk`, `shared`, `validators/multi-llm-ensemble`. `npm run test:unit --workspace=packages/<pkg>`. Uploads Codecov coverage. |
| `integration-tests` | — | always | Spins Redis 7 + MongoDB 6.0 services. `npm run test:integration`. Uploads Codecov coverage. |
| `e2e-tests-vscode` | — | always | Builds extension, runs `npm run test:e2e --workspace=extensions/vscode` via xvfb |
| `api-tests` | — | always | Spins Redis + MongoDB. Builds API. Starts API server. Runs `npm run test:api`. Runs Newman against `tests/postman/api-collection.json`. |
| `worker-tests` | — | always | Spins Redis 7. `npm run test --workspace=apps/worker` |
| `security` | — | always | Trivy filesystem scan → SARIF upload to GitHub Security. `npm audit --audit-level=moderate`. |
| `performance` | — | PR only | Spins Redis + MongoDB. `npm run test:performance`. Uploads results as artifact. |
| `deploy-staging` | lint, unit-tests, integration-tests, api-tests, worker-tests, security | `refs/heads/develop` | Placeholder kubectl deploy to staging |
| `deploy-production` | lint, unit-tests, integration-tests, api-tests, worker-tests, security | tag push `refs/tags/*` | Placeholder kubectl deploy to production. Creates GitHub Release. |
| `publish-extension` | e2e-tests-vscode | tag push `refs/tags/*` | `vsce package` → `vsce publish -p $VSCE_TOKEN` → `ovsx publish -p $OVSX_TOKEN` |

**Critical quality gate issues (structural problems — see Section 10)**:
- CI uses `npm ci` but the repo uses **pnpm** — `npm ci` will fail on a pnpm workspace
- `npm run type-check` script does not exist in root `package.json` — lint job will fail
- `npm run test:unit`, `npm run test:integration`, `npm run test:api`, `npm run test:performance` scripts do not exist — multiple jobs will fail
- `validators/multi-llm-ensemble` package is referenced but does not appear on disk
- Newman Postman collection at `tests/postman/api-collection.json` does not appear to exist

---

## 6. Development Commands

### Root (via Turborepo)

```bash
pnpm install          # Install all workspace dependencies
pnpm dev              # turbo run dev (all workspaces)
pnpm dev:api          # turbo run dev --filter=@ai-validator/api
pnpm build            # turbo run build (all, respects dep order)
pnpm test             # turbo run test (all)
pnpm lint             # turbo run lint (all)
pnpm format           # prettier --write "**/*.{ts,tsx,md,json}"
pnpm clean            # turbo run clean && rimraf node_modules
pnpm start:all        # turbo run start (api + dashboard + worker)
pnpm start:api        # turbo run start --filter=@ai-validator/api
pnpm start:worker     # turbo run start --filter=@ai-validator/worker
```

### API (`apps/api`)

```bash
pnpm --filter @ai-validator/api dev     # nodemon + ts-node src/server.ts
pnpm --filter @ai-validator/api build   # tsc
pnpm --filter @ai-validator/api start   # node dist/server.js
pnpm --filter @ai-validator/api test    # npm run build && jest
pnpm --filter @ai-validator/api run create-admin   # ts-node src/scripts/create-admin.ts
```

### Worker (`apps/worker`)

```bash
pnpm --filter @ai-validator/worker dev    # nodemon + ts-node src/worker.ts
pnpm --filter @ai-validator/worker build  # tsc
pnpm --filter @ai-validator/worker start  # node dist/worker.js
pnpm --filter @ai-validator/worker test   # jest
```

### Dashboard (`apps/dashboard`)

```bash
pnpm --filter ai-validator-dashboard dev    # next dev -p 3002
pnpm --filter ai-validator-dashboard build  # next build
pnpm --filter ai-validator-dashboard start  # next start -p 3002
pnpm --filter ai-validator-dashboard lint   # next lint
```

### VS Code Extension (`extensions/vscode`)

```bash
pnpm --filter villa-code build     # node build.js (webpack)
pnpm --filter villa-code compile   # tsc -p ./
pnpm --filter villa-code watch     # webpack --mode development --watch
pnpm --filter villa-code package   # npm run build && vsce package --allow-missing-repository --no-dependencies
pnpm --filter villa-code publish   # npm run build && vsce publish --no-dependencies
```

Launch for debugging: open `extensions/vscode/` in VS Code, press F5 (Extension Development Host).

### Shared Packages

```bash
pnpm --filter @ai-validator/shared build   # tsc
pnpm --filter @ai-validator/shared dev     # tsc -w
pnpm --filter @ai-validator/validator-sdk build  # tsc
pnpm --filter @ai-validator/validator-sdk dev    # tsc -w
```

### PM2 (Production)

```bash
pm2 start ecosystem.config.js               # 1 API + 1 Worker
WORKER_REPLICAS=5 pm2 start ecosystem.config.js  # 1 API + 5 Workers
pm2 reload worker
pm2 monit
pm2 logs worker
```

---

## 7. Deployment Configs

### Railway (`railway.toml`)

```toml
[build]
builder = "nixpacks"

[deploy]
startCommand = "pnpm run start:api"
restartPolicyType = "on_failure"
```

Single-service Railway deploy of the API only. No Railway config for worker. No environment variable declarations — all secrets must be set manually in Railway dashboard.

### Render (`render.yaml`)

Deploys from `https://github.com/joModes-1/Extention`, branch **`Dashboard`** (not `main` or `master`).

**Services**:

| Service | Type | Build Command | Start Command |
|---------|------|--------------|---------------|
| `extention-api` | web | `pnpm install --no-frozen-lockfile && pnpm -r --filter=@ai-validator/shared --filter=@ai-validator/validator-sdk --filter=@ai-validator/api run build && pnpm -r --filter=@ai-validator/worker run build` | `node apps/api/dist/server.js` |
| `extention-worker-1` | worker | (same, includes worker) | `node apps/worker/dist/worker.js` |
| `extention-worker-2` | worker | (same) | `node apps/worker/dist/worker.js` |
| `extention-worker-3` | worker | (same) | `node apps/worker/dist/worker.js` |

**Env vars declared in render.yaml** (values set in Render dashboard):

| Variable | Value in YAML | Service |
|----------|--------------|---------|
| NODE_ENV | production | api |
| PORT | 3000 | api |
| QUEUE_DRIVER | agenda | api |
| NODE_ENV | production | worker-1/2/3 |
| AGENDA_CONCURRENCY | 5 | worker-1/2/3 |

All sensitive vars (MONGODB_URI, JWT_SECRET, AI API keys) must be configured manually in the Render dashboard. Three independent worker processes = effective max 15 parallel AI calls (3 × AGENDA_CONCURRENCY 5).

### Netlify (`netlify.toml`)

Deploys dashboard from root with Next.js plugin.

```toml
[build]
  command = "pnpm install --no-frozen-lockfile && pnpm --filter ai-validator-dashboard build"
  publish = "apps/dashboard/.next"

[build.environment]
  NODE_VERSION = "20"

[[plugins]]
  package = "@netlify/plugin-nextjs"
```

### Vercel (`vercel.json`)

```json
{
  "installCommand": "npm install",
  "buildCommand": "turbo run build"
}
```

Minimal config present — uses `npm install` not `pnpm`, would build entire monorepo. Appears to be a stub or legacy config.

### PM2 Ecosystem (`ecosystem.config.js`)

| Process | Script | Instances | Exec Mode |
|---------|--------|-----------|-----------|
| `api` | `apps/api/dist/server.js` | 1 | fork |
| `worker` | `apps/worker/dist/worker.js` | `WORKER_REPLICAS` (default 1) | fork |

Worker env: `QUEUE_DRIVER=agenda`, `AGENDA_CONCURRENCY=5`, `AGENDA_POLL_INTERVAL=5 seconds`

---

## 8. Environment Variables

### `apps/api/.env.example` — COMPLETE LIST

**CRITICAL: This `.env.example` contains a real MongoDB connection string with what appears to be a credential placeholder but formatted like a real URI, and a real JWT secret placeholder. The MongoDB URI format `mongodb+srv://joModes:REDACTED@villa-cluster.oiik8cf.mongodb.net/ai_validator` names a real Atlas cluster.**

| Variable | Example Value | Purpose |
|----------|--------------|---------|
| `NODE_ENV` | `development` | Runtime environment |
| `PORT` | `3000` | HTTP listen port |
| `MONGODB_URI` | `mongodb+srv://joModes:REDACTED@villa-cluster.oiik8cf.mongodb.net/ai_validator` | MongoDB Atlas URI |
| `DB_NAME` | `ai_validator` | Database name |
| `JWT_SECRET` | `REDACTED` | JWT signing secret (>=32 chars in prod) |
| `JWT_EXPIRY` | `30m` | Access token lifetime |
| `REFRESH_EXPIRY` | `7d` | Refresh token lifetime |
| `API_KEY_HASH_SECRET` | `your-strong-api-key-hash-secret-here` | API key hashing secret |
| `API_BASE_URL` | `http://localhost:3000` | Self-referencing base URL |
| `API_VERSION` | `v1` | API version prefix |
| `CORS_ORIGINS` | `http://localhost:3001,http://localhost:8080` | CORS allowed origins (comma-separated) |
| `OPENAI_API_KEY` | `sk-your-actual-openai-api-key-here` | OpenAI key |
| `OPENAI_MODEL` | `gpt-4-turbo-preview` | OpenAI model |
| `OPENAI_MAX_TOKENS` | `2000` | OpenAI max tokens |
| `OPENAI_TEMPERATURE` | `0.3` | OpenAI temperature |
| `ANTHROPIC_API_KEY` | `sk-ant-api03-your-actual-anthropic-key-here` | Anthropic key |
| `ANTHROPIC_MODEL` | `claude-3-opus-20240229` | Anthropic model |
| `GEMINI_API_KEY` | `your-actual-gemini-api-key-here` | Google Gemini key |
| `GEMINI_MODEL` | `gemini-pro` | Gemini model |
| `GROQ_API_KEY` | `gsk_your-actual-groq-api-key-here` | Groq key |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Groq model |
| `GROQ_MAX_TOKENS` | `4000` | Groq max tokens |
| `GROQ_TEMPERATURE` | `0.3` | Groq temperature |
| `FEATURE_AI_VALIDATION` | `true` | Feature flag |
| `FEATURE_BATCH_VALIDATION` | `true` | Feature flag |
| `FEATURE_REALTIME_UPDATES` | `true` | Feature flag |
| `FEATURE_SELF_HOSTING` | `false` | Feature flag |
| `RATE_LIMIT_FREE` | `10` | Free plan RPM |
| `RATE_LIMIT_PRO` | `60` | Pro plan RPM |
| `RATE_LIMIT_TEAM` | `120` | Team plan RPM |
| `RATE_LIMIT_ENTERPRISE` | `500` | Enterprise plan RPM |
| `QUEUE_CONCURRENCY` | `5` | Queue concurrency (read by config; Agenda uses `AGENDA_CONCURRENCY`) |
| `MAX_JOBS` | `100` | Max jobs |
| `RETRY_ATTEMPTS` | `3` | Job retry count |
| `CACHE_TTL_DEFAULT` | `86400` | Default cache TTL in seconds (24h) |
| `CACHE_TTL_SECURITY` | `7200` | Security result cache TTL (2h) |
| `CACHE_TTL_AI` | `21600` | AI result cache TTL (6h) |

### Additional Vars from `VILLA_ARCHITECTURE.md` (not in `.env.example`)

| Variable | Purpose |
|----------|---------|
| `PLATFORM_PROVIDER` | AI provider: `openrouter` / `anthropic` / `openai` |
| `PLATFORM_API_KEY` | Platform-level AI API key (server-side, not BYOK) |
| `PLATFORM_BASE_URL` | AI API base URL (e.g. `https://openrouter.ai/api/v1`) |
| `PLATFORM_MODEL` | Default AI model (e.g. `deepseek/deepseek-v4-flash`) |
| `DISK_CACHE_DIR` | Override for disk cache directory (multi-host NFS/PVC) |
| `DISABLED_VALIDATORS` | Comma-separated list of validator IDs to disable |
| `LOG_LEVEL` | Winston log level override |
| `QUIET_LOGS` | `1` or `true` suppresses debug to warn on console |

### Worker-Specific Env Vars (from `VILLA_ARCHITECTURE.md`)

| Variable | Purpose |
|----------|---------|
| `AGENDA_CONCURRENCY` | In-process parallel job count (default 5) |
| `AGENDA_POLL_INTERVAL` | MongoDB poll frequency (default `1 second`) |
| `WORKER_REPLICAS` | PM2 replica count (default 1) |
| `QUEUE_DRIVER` | Queue backend (`agenda`) |

### `apps/dashboard/.env.example`

| Variable | Example | Purpose |
|----------|---------|---------|
| `API_URL` | `http://localhost:3000` | Server-side API URL |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3000` | Client-side API URL |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3002` | Dashboard's own URL |
| `NEXT_PUBLIC_WS_URL` | `ws://localhost:3000` | WebSocket URL |
| `NODE_ENV` | `development` | Runtime environment |

### From `config/index.ts` (runtime-parsed, not all in `.env.example`)

| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `3001` | Config default differs from render.yaml (3000) |
| `API_BASE_URL` | `http://localhost:3001` | |
| `API_VERSION` | `v1` | |
| `JWT_SECRET` | dev default string | Throws in production if absent or < 32 chars |
| `JWT_EXPIRY` | `30m` | |
| `REFRESH_EXPIRY` | `7d` | |
| `ANTHROPIC_MODEL` | `claude-3-opus-20240229` | |
| `QUEUE_CONCURRENCY` | `50` | **Default 50 in code vs 5 in .env.example** |
| `MAX_JOBS` | `100` | |
| `RETRY_ATTEMPTS` | `3` | |
| `CACHE_TTL_DEFAULT` | `86400` | |
| `CACHE_TTL_SECURITY` | `7200` | |
| `CACHE_TTL_AI` | `21600` | |

### From Logger (`config/logger.ts`)

| Variable | Purpose |
|----------|---------|
| `LOG_LEVEL` | Override log level |
| `QUIET_LOGS` | `1`/`true` = raise console threshold to `warn` |

---

## 9. External Repos — `cline-main/cline-main/`

### Identity

- **Package name**: `claude-dev`
- **Display name**: Cline
- **Version**: `3.74.0`
- **Original author**: Cline Bot Inc.
- **License**: Apache-2.0
- **Upstream**: `https://github.com/cline/cline`
- **Homepage**: `https://cline.bot`
- **VS Code engine requirement**: `^1.84.0`

### Purpose in This Project

The Cline fork provides an **autofix engine** — when Villa Code identifies a bug or issue in user code, the autofix engine (via `dist-autofix/autofix-entry.cjs`) applies AI-generated patches to the editor file, managing diffs and write operations. This is integrated via `apps/api/src/integrations/autofix/router.ts`.

### Relationship to Host

- Embedded as a **subdirectory** in the monorepo, not a git submodule
- **Not in `pnpm-workspace.yaml`** — it is NOT a pnpm workspace package; it manages its own `node_modules`
- Six source files have been **modified** from upstream (`autofix-entry.ts`, `core/controller/index.ts`, `core/task/index.ts`, `core/task/tools/handlers/WriteToFileToolHandler.ts`, `hosts/host-provider-standalone.ts`, `integrations/editor/DiffViewProvider.ts`, `integrations/editor/FileEditProvider.ts`, `utils/path.ts`)
- The **built artifacts** (`dist-autofix/*.cjs`, `*.cjs.map`) are **committed to git** and are currently modified on the working tree
- The fork carries the full Cline dependency tree including heavy AI SDKs (Anthropic, OpenAI, Vertex, Bedrock, Mistral, Cerebras, etc.), OpenTelemetry, gRPC, Playwright, and 50+ other dependencies

---

## 10. Structural Problems Found

### P0 — Critical Blockers

#### [P0] Committed Build Artifacts in `cline-main/dist-autofix/`
**File**: `cline-main/cline-main/dist-autofix/autofix-entry.cjs`, `host-provider-standalone.cjs`, `*.map`  
**Category**: Architecture  
**Finding**: Compiled CJS bundles and source maps are committed to git and are in a modified state on the working tree. They must be rebuilt manually after every source change. The `.gitignore` for this subdirectory does not exclude `dist-autofix/`.  
**Impact**: Stale artifacts can be deployed. Source map desync causes misleading debugger output. Any contributor who modifies cline-main source and forgets to rebuild ships a broken autofix.  
**Fix**: Add `dist-autofix/` to `cline-main/cline-main/.gitignore`. Add a build step for the fork to the CI pipeline and Turborepo pipeline.

#### [P0] CI Pipeline Uses `npm ci` in a pnpm Monorepo
**File**: `.github/workflows/ci.yml` (lines 30, 56, 101, 133, 174, 213, 266, 335)  
**Category**: Testing  
**Finding**: Every CI job runs `npm ci` for dependency installation. The project uses pnpm@10.0.0 with a `pnpm-lock.yaml`. `npm ci` will fail because there is no `package-lock.json` and `npm` does not understand pnpm workspace protocol (`workspace:*`).  
**Impact**: All CI jobs fail on dependency install. The CI pipeline is entirely non-functional against the actual codebase.  
**Fix**: Replace `npm ci` with `pnpm install --frozen-lockfile` in all CI jobs. Add `pnpm/action-setup@v4` step before `setup-node`.

#### [P0] CI References Non-Existent Test Scripts
**File**: `.github/workflows/ci.yml`  
**Category**: Testing  
**Finding**: CI calls `npm run type-check` (no such script in root `package.json`), `npm run test:unit`, `npm run test:integration`, `npm run test:api`, `npm run test:performance` (none exist in root `package.json`). The `validators/multi-llm-ensemble` package referenced in the unit-test matrix does not exist on disk.  
**Impact**: CI fails on every branch push and PR, providing no protection.  
**Fix**: Audit which test scripts actually exist per package. Add `type-check` script to root (`turbo run type-check`). Remove or replace non-existent test targets.

#### [P0] Real MongoDB Atlas Cluster Credentials in `.env.example`
**File**: `apps/api/.env.example` (line 7)  
**Category**: Security  
**Finding**: The `.env.example` file names a real Atlas cluster hostname (`villa-cluster.oiik8cf.mongodb.net`) with a username (`joModes`) that is committed to the public GitHub repo `joModes-1/Extention`. Even with a placeholder password, the cluster address is exposed.  
**Impact**: Exposes infrastructure topology. If the password was ever accidentally committed or is weak, the database is compromised.  
**Fix**: Replace the entire URI with a fully generic example (`mongodb+srv://user:password@cluster.mongodb.net/ai_validator`). Rotate the Atlas password immediately.

### P1 — Fix Before Launch

#### [P1] Worker Has No `.env.example`
**File**: `apps/worker/` (missing)  
**Category**: Architecture  
**Finding**: `apps/api/.env.example` and `apps/dashboard/.env.example` exist, but there is no `apps/worker/.env.example`. The worker requires its own env vars (`MONGODB_URI`, `PLATFORM_PROVIDER`, `PLATFORM_API_KEY`, `PLATFORM_BASE_URL`, `PLATFORM_MODEL`, `QUEUE_DRIVER`, `AGENDA_CONCURRENCY`, `AGENDA_POLL_INTERVAL`, `DISK_CACHE_DIR`, `DISABLED_VALIDATORS`).  
**Impact**: New contributors/operators have no reference for required worker environment; misconfigured workers silently fail or consume wrong queue.  
**Fix**: Create `apps/worker/.env.example` with all required variables documented.

#### [P1] `QUEUE_CONCURRENCY` Default Mismatch: Config Default 50 vs `.env.example` 5
**File**: `apps/api/src/config/index.ts:66` vs `apps/api/.env.example:57`  
**Category**: Logic  
**Finding**: The config object defaults `QUEUE_CONCURRENCY` to `50` (`parseInt(process.env.QUEUE_CONCURRENCY || '50')`), but the `.env.example` shows `5` and the Render/PM2 configs set `AGENDA_CONCURRENCY=5`. The two variable names (`QUEUE_CONCURRENCY` vs `AGENDA_CONCURRENCY`) also differ between config and the worker/deployment configs.  
**Impact**: A production deployment that doesn't set either variable will run with 50 concurrent queue slots, which is 10× the intended throughput and may exhaust MongoDB connections or AI API rate limits.  
**Fix**: Unify variable names. Default in code should match documentation/`.env.example`. Explicitly set in all deployment configs.

#### [P1] Dashboard Excluded from Root `package.json` Workspaces but Included in `pnpm-workspace.yaml`
**File**: `package.json:8` (`"!apps/dashboard"`); `pnpm-workspace.yaml:2` (`'apps/*'`)  
**Category**: Architecture  
**Finding**: `package.json.workspaces` explicitly excludes `apps/dashboard`, but `pnpm-workspace.yaml` includes all of `apps/*`. Turborepo reads the pnpm workspace file but the npm workspace array is inconsistent. The dashboard has its own `package.json` with a different package name (`ai-validator-dashboard` not `@ai-validator/dashboard`) and is NOT a scoped package, which is why Turborepo filter `--filter=@ai-validator/dashboard` would fail — the correct filter is `--filter=ai-validator-dashboard`.  
**Impact**: Turborepo commands targeting the dashboard with the wrong filter name silently do nothing. The root `start:dashboard` script uses `--filter=@ai-validator/dashboard` which will match nothing.  
**Fix**: Rename dashboard package to `@ai-validator/dashboard` OR fix all filter flags in root `package.json` scripts to use `ai-validator-dashboard`.

#### [P1] Committed `.vsix` Packages in `extensions/` Directory
**File**: `extensions/villa-code-1.1.3.vsix` through `extensions/villa-code-1.6.2.vsix` (13 files)  
**Category**: Architecture  
**Finding**: 13 built VS Code extension packages are committed directly to the repository. These are binary build artifacts, likely totalling tens of MB, and change every release.  
**Impact**: Repository bloat. Every `git clone` downloads all historical VSIX binaries. GitHub Storage limits apply. CI/CD already publishes extension via `vsce publish`.  
**Fix**: Add `*.vsix` to root `.gitignore`. Remove committed binaries with `git filter-repo` or BFG. Store releases in GitHub Releases or the VS Code Marketplace only.

#### [P1] Multiple `pnpm-lock.yaml` Variants Committed
**File**: `pnpm-lock.yaml.1549276675`, `pnpm-lock.yaml.213935821`, `pnpm-lock.yaml.4099847241`, `pnpm-lock.yaml.427834`  
**Category**: Architecture  
**Finding**: Four numbered copies of the lockfile exist alongside the canonical `pnpm-lock.yaml`. These are likely conflict-resolution backups.  
**Impact**: Confuses dependency resolution tooling; creates uncertainty about which lockfile is canonical; pollutes the repository.  
**Fix**: Delete all numbered variants. Add `pnpm-lock.yaml.*` to `.gitignore`.

#### [P1] Dozens of Ad-Hoc Test Scripts Committed at Root
**File**: Root directory: `test-*.js`, `test-*.ts`, `test.js`, `curl`, `out.txt`, `scoped-*.json`, `validation-*.json`, etc. (50+ files)  
**Category**: Architecture  
**Finding**: The repository root contains 50+ one-off test scripts, debug output files, JSON request payloads, and scratch files. Many reference hardcoded localhost URLs, API keys in plaintext, or production endpoints.  
**Impact**: Sensitive data exposure risk. Repository noise makes navigation and onboarding extremely difficult. These files are executed in unexpected contexts.  
**Fix**: Move functional test scripts to `apps/api/test/` or `scripts/`. Delete all throwaway scripts and debug outputs. Add root-level patterns to `.gitignore` to prevent recurrence.

#### [P1] PORT Inconsistency Between Config Default (3001) and Deployment Configs (3000)
**File**: `apps/api/src/config/index.ts:39` vs `render.yaml` vs `SETUP_GUIDE.md`  
**Category**: Architecture  
**Finding**: `config/index.ts` defaults `PORT` to `3001`. `render.yaml` sets `PORT=3000`. `SETUP_GUIDE.md` documents port 3000. `README.md` also references 3000. The extension's default API URL is `https://extention-4ky7.onrender.com` (Render sets PORT=3000 there). Local dev will bind to 3001 unless `PORT=3000` is set, breaking the dashboard's default `NEXT_PUBLIC_API_URL=http://localhost:3000`.  
**Fix**: Change config default to `3000`. Or document that local `.env` must set `PORT=3000`.

### P2 — Technical Debt

#### [P2] README Documents BullMQ/Redis; Actual Implementation Uses Agenda/MongoDB
**File**: `README.md`, `SETUP_GUIDE.md`, `apps/worker/package.json`  
**Category**: Architecture  
**Finding**: The README architecture section states "BullMQ Workers: Handles async validation jobs" and "Redis Cache: Stores validation results." The actual implementation uses Agenda.js with MongoDB as the job queue, and a disk-based cache (`DiskCache`) — no Redis, no BullMQ. `apps/worker/package.json` has no BullMQ or ioredis dependency.  
**Impact**: Operators provision Redis unnecessarily. Developers implement wrong mental model.  
**Fix**: Update README and SETUP_GUIDE to document Agenda + MongoDB + DiskCache. Remove Redis from Docker Compose and Quick Start prerequisites.

#### [P2] Monitoring Config References `bullmq_*` Prometheus Metrics That Will Never Fire
**File**: `monitoring/alerts/application.yml:40-48`  
**Category**: Architecture  
**Finding**: The Prometheus alert rule `WorkerQueueBacklog` queries `bullmq_queue_waiting{queue="validation"} > 1000` and `WorkerHighFailureRate` queries `bullmq_job_failed_total`. Since the implementation uses Agenda (not BullMQ), these metrics will never be emitted and the alerts will never fire.  
**Impact**: Worker queue alerts are dead. Queue backlogs will go undetected.  
**Fix**: Replace BullMQ metric queries with Agenda-compatible metrics (custom Prometheus counters in worker code), or remove and rewrite the alerts.

#### [P2] Root `package.json` Has Production Dependencies That Should Be App-Local
**File**: `package.json:49-56`  
**Category**: Architecture  
**Finding**: `@anthropic-ai/sdk`, `openai`, `jsonwebtoken`, `tree-sitter`, `tree-sitter-javascript`, `tree-sitter-typescript` are declared as `dependencies` (not `devDependencies`) in the root workspace package. These are heavyweight runtime libraries that belong in `apps/api` or specific packages, not at the workspace root.  
**Impact**: These packages are hoisted to root `node_modules` and installed in every context, including the dashboard and extension build pipelines. Version conflicts with app-local versions (e.g., root `@anthropic-ai/sdk@^0.39.0` vs api's `@anthropic-ai/sdk@^0.10.0`).  
**Fix**: Move to the specific apps/packages that use them. Declare as devDependencies at root if used only for scripts.

#### [P2] Turbo Pipeline Has Incorrect `cache: true` on `start` (Persistent) Task
**File**: `turbo.json:9`  
**Category**: Architecture  
**Finding**: `start` task is marked `persistent: true` AND `cache: true`. Turborepo explicitly warns that persistent tasks should not be cached, as they run indefinitely.  
**Fix**: Remove `cache: true` from the `start` pipeline entry.

#### [P2] Turbo Pipeline Has `cache: true` on `dev` and `clean` Tasks
**File**: `turbo.json:13-15`, `18-20`  
**Category**: Architecture  
**Finding**: `dev` (persistent) is marked `cache: true`. `clean` is also marked `cache: true` — caching a clean operation means running it again may skip deletion and leave stale artifacts.  
**Fix**: Set `cache: false` for both `dev` and `clean` tasks in `turbo.json`.

#### [P2] `apps/cli/` Present on Disk but Not Documented
**File**: `apps/cli/`  
**Category**: Architecture  
**Finding**: A `cli/` directory exists under `apps/` (contains `package.json`, `dist/`, `esbuild.mjs`, `src/`). It is a Cline CLI build. It is not mentioned in `VILLA_ARCHITECTURE.md`, `README.md`, or `SETUP_GUIDE.md`.  
**Impact**: Unclear ownership and purpose. Could be dead code or a security surface.  
**Fix**: Document the CLI app's purpose and intended users, or remove if unused.

#### [P2] Cline Fork Not Isolated — No Submodule, No Workspace Package
**File**: `cline-main/cline-main/`  
**Category**: Architecture  
**Finding**: The Cline fork is embedded as a plain directory, not as a git submodule and not as a pnpm workspace package. There is no mechanism to pull upstream updates or track the diff from upstream.  
**Impact**: The fork will drift from upstream security patches and bug fixes with no automated visibility. Heavy duplicate dependencies (full Cline dep tree) are installed independently.  
**Fix**: Convert to a git submodule pointing to an internal fork. Or, extract only the autofix-related modules into a proper workspace package and discard the rest of the Cline source tree.

#### [P2] Multiple Log Files Potentially Committed
**File**: `logs/` directory  
**Category**: Security  
**Finding**: A `logs/` directory exists at root (referenced by `config/logger.ts` as `logs/error.log` and `logs/combined.log`). If these files contain actual request logs, they may contain user data, tokens, or PII.  
**Impact**: Sensitive operational data in git history.  
**Fix**: Add `logs/` to `.gitignore`. Verify no log files are currently tracked with `git ls-files logs/`.

---

## Summary Table of Structural Problems

| Priority | Count | Issues |
|----------|-------|--------|
| P0 | 4 | Committed dist artifacts, broken CI (npm vs pnpm), broken CI test scripts, credentials in .env.example |
| P1 | 7 | Missing worker .env.example, QUEUE_CONCURRENCY mismatch, dashboard workspace exclusion, committed .vsix files, duplicate lockfiles, 50+ root test scripts, PORT inconsistency |
| P2 | 8 | README/reality mismatch (BullMQ vs Agenda), dead monitoring alerts, root-level production deps, turbo cache misconfig ×3, undocumented CLI app, non-isolated cline fork, possible log commits |

**Total structural problems found: 19**
