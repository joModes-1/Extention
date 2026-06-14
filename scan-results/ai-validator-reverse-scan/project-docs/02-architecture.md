# Architecture Document — Villa Code (AI Validator)

> Evidence source: discovery phases 01, 05, 07. Scan date 2026-06-12.
> This document describes the ACTUAL deployed architecture, not the README description.

---

## 1. System Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│  Developer Machine                                                   │
│  ┌──────────────────┐   JWT / API Key   ┌─────────────────────────┐ │
│  │  VS Code          │ ─────────────────▶│  Express API            │ │
│  │  (villa-code ext) │ ◀─────────────── │  apps/api               │ │
│  │                   │   SSE / WS        │  Render.com (port 3000) │ │
│  └──────────────────┘                   └────────────┬────────────┘ │
│                                                       │              │
│  ┌──────────────────┐   Admin/User UI  ┌─────────────▼────────────┐ │
│  │  Browser          │ ─────────────▶  │  MongoDB Atlas           │ │
│  │  (dashboard)      │                 │  ai_validator database   │ │
│  │  Netlify          │                 └─────────────┬────────────┘ │
│  └──────────────────┘                               │              │
│                                         ┌───────────▼────────────┐  │
│                                         │  Agenda.js Workers     │  │
│                                         │  apps/worker (×3)      │  │
│                                         │  Render.com workers    │  │
│                                         └────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

**Key facts diverging from README**:
- Queue: **Agenda.js + MongoDB** (NOT BullMQ + Redis)
- Cache: **DiskCache** on API process filesystem (NOT Redis)
- Dashboard: **Netlify** (NOT the same host as API)
- API has 1 instance; Worker has 3 independent instances on Render

---

## 2. Component Breakdown

### 2.1 API Server (`apps/api`)

| Property | Value |
|---------|-------|
| Framework | Express.js 4.18.2 |
| Language | TypeScript 5.3 |
| Entry point | `src/server.ts` |
| Port | 3001 (dev) / 3000 (prod, set by Render) |
| Key middleware (global) | helmet, cors, compression, morgan, express.json (10mb), errorHandler |
| Auth | Stateless JWT (HS256). Live DB lookup on every authenticated request. |
| WebSocket | Socket.IO 4.6 on same HTTP server |
| AI integration | Anthropic SDK, OpenAI SDK, direct fetch to OpenRouter |
| Job enqueueing | Agenda.js → MongoDB `agendaJobs` collection |
| Caching | DiskCache (filesystem, `.cache/validations/`) |
| Deployment | Render.com — single web service, `node apps/api/dist/server.js` |

**Responsibilities**:
- Authenticate requests and enforce credit/quota gates
- Synchronous validation (run orchestrator inline)
- Asynchronous validation (enqueue Agenda job)
- WebSocket real-time updates
- PesaPal payment initiation and IPN handling
- GitHub PR review webhook handler (conditional)
- Autofix coordination (calls cline-main CJS bundle via child process)

### 2.2 Worker (`apps/worker`)

| Property | Value |
|---------|-------|
| Queue | Agenda.js polling MongoDB every 1 second (configurable) |
| Concurrency | 5 per process (`AGENDA_CONCURRENCY`), 3 processes = 15 total |
| Entry point | `src/worker.ts` |
| Dependency | Imports `@ai-validator/api` workspace package at runtime |
| Job type | `ai-validation` — runs orchestrator, writes result to job document |
| Deployment | 3 independent Render worker services: `extention-worker-1/2/3` |

**Critical**: The worker is NOT self-contained. It imports the API's orchestrator, config, services, and validators at runtime. You must build the API package (`pnpm --filter @ai-validator/api build`) before starting the worker.

### 2.3 Dashboard (`apps/dashboard`)

| Property | Value |
|---------|-------|
| Framework | Next.js 14.2.35 (App Router) |
| Port | 3002 |
| Auth | Cookie-based (`accessToken` HttpOnly-equivalent cookie checked by Next.js middleware) |
| API communication | Client-side `axios` to `NEXT_PUBLIC_API_URL`; server-side Next.js API routes proxy to Express API |
| Package name | `ai-validator-dashboard` (not scoped — Turborepo filter is `ai-validator-dashboard`) |
| Deployment | Netlify with `@netlify/plugin-nextjs` |
| Workspace status | Excluded from root `package.json.workspaces` but included in `pnpm-workspace.yaml` — inconsistency |

### 2.4 VS Code Extension (`extensions/vscode`)

| Property | Value |
|---------|-------|
| Extension ID | `ai-validator.villa-code` |
| Version | 1.1.6 (package.json) |
| Activation | `onStartupFinished` + language activation events (TS, JS, Python, Java, C#, C++, C) |
| Bundler | webpack 5 |
| Auth storage | VS Code `context.secrets` (OS keychain / Windows Credential Manager) |
| API client | `ValidationClient` (SSE + REST), `axios` for auth/management |
| WebSocket | socket.io-client 4.6 |
| Key command | `Ctrl+Shift+V` / `Cmd+Shift+V` → validate current file |

### 2.5 Cline Fork (`cline-main/cline-main`)

| Property | Value |
|---------|-------|
| Upstream | `cline/cline` v3.74.0 (Apache-2.0) |
| Purpose | Autofix engine — applies AI-generated file patches |
| Integration point | `apps/api/src/integrations/autofix/router.ts` loads `dist-autofix/autofix-entry.cjs` |
| Build artifacts | `dist-autofix/*.cjs` committed to git (must rebuild after source changes) |
| Isolation | Not a pnpm workspace package; has its own `node_modules` |
| Modified files | 8 files modified from upstream: `autofix-entry.ts`, `core/controller/index.ts`, `core/task/index.ts`, `WriteToFileToolHandler.ts`, `host-provider-standalone.ts`, `DiffViewProvider.ts`, `FileEditProvider.ts`, `utils/path.ts` |
| Current status | **Broken** — 3 bugs cause file writes to revert after 3.5s |

---

## 3. Data Flow — Validation Request Lifecycle

### Synchronous validation (extension → API inline):
```
1. Extension: user triggers Ctrl+Shift+V
2. Extension → POST /api/v1/validate/sync  (JWT Bearer)
   Body: { content, fileName, language, preferences }
3. API: authenticate → abuseProtection → quotaCheck → creditCheck → validateRequest
4. API: QueueService.enqueue() → Agenda.js MongoDB job
5. API: poll loop (200ms) waiting for job status = 'succeeded'
6. Worker: picks up job via Agenda poll (every 1s)
7. Worker: Orchestrator.run()
   a. Check DiskCache (hash + validatorVersion + rulesHash)
   b. Cache HIT → return cached ValidationResult docs
   c. Cache MISS → run ChunkManager → call Claude API
8. Worker: write ValidationResult docs to MongoDB
9. Worker: mark Agenda job complete
10. API: poll loop sees 'succeeded' → fetch ValidationResult docs
11. API: CreditService.reserveAndDeduct(userId, inputTokens, outputTokens)
12. API → Extension: { issues, summary, stats }
13. Extension: DiagnosticsManager updates VS Code problems panel
```

### Streaming validation:
```
Same as above except:
- Step 2: POST /api/v1/validate/stream-session-files
- Step 12: GET /api/v1/validate/stream/:sessionId (SSE)
  Events: connected, ping, per-file progress, stream-complete
- StreamingService.streamAIResponse() drips response at 50ms/char (fake stream)
```

---

## 4. Technology Decision Rationale

| Decision | Choice | Why (from code/config evidence) |
|---------|--------|--------------------------------|
| Queue | Agenda.js + MongoDB | Simpler than BullMQ — no Redis dependency; MongoDB already required |
| Cache | DiskCache | No Redis in stack; filesystem cache works for single-node |
| Auth | Stateless JWT | Extension must work offline; DB round-trip on every request for status check |
| Payment | PesaPal | East Africa market focus; supports M-Pesa, local bank transfers |
| AI | OpenRouter (default) | Vendor-neutral proxy; can swap underlying model via env var |
| Autofix | Cline fork | Cline provides mature file-editing agent; forked to add Villa-specific entry point |
| Extension bundler | webpack | Standard VS Code extension bundling |

---

## 5. Integration Architecture

| Service | Purpose | Type | Auth |
|---------|---------|------|------|
| MongoDB Atlas | Primary database, job queue | Mongoose ODM | Connection string |
| PesaPal | Payment processor (East Africa) | REST API + GET IPN | OAuth2 consumer key/secret |
| OpenRouter / Anthropic | AI inference | REST API | Bearer token (env var) |
| GitHub App | PR review webhooks | GitHub App + Webhooks | HMAC-SHA256 (with bypass risk) |
| Nodemailer / SMTP | Transactional email | SMTP | Username/password |
| DiskCache | Validation result cache | Filesystem | N/A |

---

## 6. Deployment Architecture

### Production topology:
```
Internet
  │
  ├─▶  Netlify CDN ──▶  Dashboard (Next.js SSR)  [villacode.site]
  │                        │ API calls
  │                        ▼
  └─▶  Render.com
         ├─ extention-api (web)   ──▶  Express API  [extention-4ky7.onrender.com]
         ├─ extention-worker-1     ─┐
         ├─ extention-worker-2     ─┼─▶  Agenda.js workers (all share MongoDB)
         └─ extention-worker-3     ─┘
                    │
                    ▼
             MongoDB Atlas  [villa-cluster.oiik8cf.mongodb.net/ai_validator]
```

**Note**: Render deploys from branch `Dashboard` (not `main` or `master`) as declared in `render.yaml`. This is likely intentional but worth confirming.

---

## 7. Known Architectural Flaws

| Severity | Flaw | Impact |
|---------|------|--------|
| P0 | CORS empty array reflects all origins | Cross-origin credential theft |
| P0 | Autofix accepts arbitrary `workspaceRoot` — no sandbox | Arbitrary server file write |
| P1 | Worker imports API package — no isolation | Worker build depends on full API compile |
| P1 | DiskCache not shared between worker processes | Cache misses on jobs handled by different workers |
| P1 | Cline fork dist artifacts committed to git | Stale autofix bundles shipped on deploy |
| P1 | BillingService / AnalyticsService in-process only | State lost on every restart/deploy |
| P1 | WorkspaceGraphManager singleton — ignores workspaceRoot param | Multi-user graph corruption |
| P2 | Root package.json has production deps that belong in apps | Version conflicts, unnecessary bundle bloat |
| P2 | pnpm-workspace.yaml and package.json.workspaces disagree on dashboard | Turborepo filter flags broken |
| P2 | Two MongoDB database names: `ai_validator` and `villa_db` | Ambiguous production data location |
