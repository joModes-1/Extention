# AGENTS.md — Villa Code (AI Validator)

> First file to read before touching any code in this repo.
> Evidence source: reverse-scan discovery phases 01–10, scan date 2026-06-12.

---

## 1. What This Project Is

**Villa Code** is a privacy-focused AI code-review platform. It ships as a VS Code sidebar extension (`ai-validator.villa-code`) that sends code to a hosted API for multi-validator analysis. The API runs AI validation (Claude primary, others stubbed), deducts credits, and streams results back to the editor via SSE or WebSocket. Users pay via PesaPal (East African payment processor). An admin dashboard (Next.js) manages users, billing, and analytics.

**Public product name**: Villa Code  
**Internal package scope**: `@ai-validator/*`  
**Production URLs**: API → `https://extention-4ky7.onrender.com` | Dashboard → `https://villacode.site`

---

## 2. Repository Structure

```
Extention-master/
├── apps/
│   ├── api/          Express.js API server — primary backend (port 3000 prod, 3001 dev default)
│   ├── dashboard/    Next.js 14 admin dashboard (port 3002)
│   ├── worker/       Agenda.js job worker — consumes MongoDB job queue
│   └── cli/          Cline CLI fork (dist only, undocumented, not in workspace config)
├── extensions/
│   └── vscode/       VS Code extension "villa-code" v1.1.6
├── packages/
│   ├── shared/       Common TypeScript types, Zod schemas, privacy/resilience utils
│   ├── validator-sdk/ Plugin SDK interfaces and base classes
│   └── validators/   Validator plugins (claude, eslint, tree-sitter, typescript, dep-cruiser)
├── cline-main/
│   └── cline-main/   Fork of cline/cline@3.74.0 (Apache-2.0) — autofix engine only
│                     NOT a pnpm workspace package; has its own node_modules
│                     Built output committed to dist-autofix/ — must rebuild after changes
└── monitoring/       Prometheus config (alert rules reference BullMQ — wrong, use Agenda)
```

---

## 3. Essential Commands

```bash
# Install (always pnpm — never npm)
pnpm install

# Start API (dev, with hot reload)
pnpm --filter @ai-validator/api dev
# → nodemon + ts-node src/server.ts on port 3001

# Start worker
pnpm --filter @ai-validator/worker dev

# Start dashboard
pnpm --filter ai-validator-dashboard dev
# → next dev -p 3002

# Build all
pnpm build

# Run tests
pnpm test
# WARNING: Most test targets in CI yml do not exist. Run per-workspace:
pnpm --filter @ai-validator/worker test

# Lint
pnpm lint

# Build VS Code extension
pnpm --filter villa-code build    # webpack bundle → dist/
pnpm --filter villa-code package  # → .vsix file

# Create admin user (run once after fresh DB)
pnpm --filter @ai-validator/api run create-admin
# WARNING: Uses hardcoded credentials. Override before running in production.

# Rebuild cline-main autofix bundle (do this after any change to cline-main/src/)
cd cline-main/cline-main && npm run build:autofix
```

---

## 4. Architecture Rules

- **Queue**: Uses **Agenda.js + MongoDB** — NOT BullMQ, NOT Redis. `QUEUE_DRIVER=agenda`. Never introduce Redis as a required dependency without a migration plan.
- **Cache**: Uses **DiskCache** (`apps/api/src/services/DiskCache.ts`) — filesystem-based, sharded by key prefix. NOT Redis. ValidationCache is in-memory per process.
- **Worker depends on API**: `apps/worker` imports from `@ai-validator/api` workspace package at runtime. Worker is not self-contained. Build API before starting worker.
- **AI providers**: Controlled by `PLATFORM_PROVIDER` env (`openrouter` default, `anthropic`). The validator plugins at `packages/validators/code/` only run the `claude`/`anthropic-claude` variant in practice — others are filtered by a hardcoded allowlist in `validators/index.ts`. Do not assume multi-validator is active.
- **Autofix**: Cline fork in `cline-main/cline-main/dist-autofix/` is loaded at runtime by `apps/api/src/integrations/autofix/`. Source changes require a manual rebuild of the CJS bundle.
- **Streaming**: `StreamingService.streamAIResponse()` is fake streaming — it computes the full response then drips character-by-character at 50ms intervals. Not real SSE from AI.
- **Two billing systems**: `CreditService` (real, persisted to MongoDB) and `BillingService` (stub, in-process Map, lost on restart). Trust `CreditService` only.

---

## 5. Security Rules — MANDATORY

These are not preferences. Violating them introduces production vulnerabilities.

1. **Never skip `authenticate` middleware** on any route that touches user data, credits, or AI resources.
2. **Never derive `userId` from request body or query string.** Always use `req.user.id` from the JWT-authenticated session.
3. **`JWT_SECRET` must always be set from env.** The fallback string `'development-only-default-secret-min-32-chars-long'` is public knowledge and must never reach any deployed environment.
4. **Never store secrets in plaintext in MongoDB.** User BYOK API keys (ModelProvider.apiKey) are currently plaintext — this is a known P0 vulnerability. Any new sensitive field must be encrypted at rest.
5. **Every webhook endpoint must verify its signature** (or re-query the origin source). The GitHub webhook router has a `GITHUB_WEBHOOK_SKIP_VERIFY` escape hatch — this must never be `true` in production.
6. **Rate limiting is currently dead code.** Before adding any new sensitive endpoint, apply `ipRateLimit` from `middleware/rateLimit.ts`. Do not assume rate limiting is active.
7. **CORS_ORIGINS must be explicitly set in production.** An empty array reflects all origins with credentials — equivalent to CORS wildcard + credentials, the most dangerous configuration.
8. **`workspaceRoot` parameters must be sandbox-validated** against an allowed prefix before any filesystem operation. The autofix endpoint currently accepts arbitrary paths — this is a known P0.

---

## 6. Database Rules

- **MongoDB via Mongoose**. Connection pool: `maxPoolSize: 10`.
- **All FK fields are stored as `String`, not `ObjectId`.** Do not use `populate()` — it won't work. All cross-collection joins are manual `findOne`/`find` calls.
- **No migration framework exists.** Schema changes are applied ad-hoc. Be cautious — rolling back is impossible. Document schema changes in a PR description.
- **Two database names in use**: `ai_validator` (primary) and `villa_db` (legacy, found in maintenance scripts). All new code uses `ai_validator` only.
- **Credit balances are stored in raw tokens** (not display credits). 1 display credit = 2000 tokens. `creditBalance` field in `credits` collection holds token count. Never treat it as a display credit count.
- **`deductActual()` can drive creditBalance negative.** There is no floor guard. Be aware when calling this method.
- **Transactions**: MongoDB supports multi-document transactions with Mongoose sessions. Use them for any operation that writes to more than one collection atomically.

---

## 7. Code Style Rules

- TypeScript strict mode. All new files must be `.ts` / `.tsx`.
- Zod for request validation. Use `validateRequest(schema)` middleware pattern. **Always validate at route boundaries.**
- Error responses must use `AppError` class and `errorHandler` middleware shape: `{ success: false, error: { code, message, details? } }`.
- Successful responses: `{ success: true, data: { ... } }`.
- Do not use `BillingService` for anything that needs to survive a process restart — it is in-memory only. Use `CreditService`.
- Do not use `AnalyticsService` for anything persisted — it is in-memory only.
- Services go in `apps/api/src/services/`. Route handlers must call services, not contain business logic directly.

---

## 8. Definition of Done

A task is complete when ALL of the following are true:

- [ ] Code compiles with `pnpm --filter <app> build` (no TypeScript errors)
- [ ] `pnpm lint` passes
- [ ] New routes have `authenticate` middleware (unless deliberately public and documented)
- [ ] New routes have `validateRequest(schema)` with a Zod schema
- [ ] Any security fix has been verified by reading the actual middleware chain, not assumed
- [ ] PR description lists every file changed and why
- [ ] No new hardcoded secrets, tokens, passwords, or credentials in source
- [ ] No new plaintext storage of sensitive fields
- [ ] If a webhook endpoint was added: signature verification is present

---

## 9. Environment Setup

### Minimum required env vars for API (`apps/api/.env`):
```
NODE_ENV=development
PORT=3001
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/ai_validator
JWT_SECRET=<at-least-32-random-chars>
API_KEY_HASH_SECRET=<at-least-32-random-chars>
PLATFORM_PROVIDER=openrouter        # or anthropic
PLATFORM_API_KEY=<your-key>
PLATFORM_MODEL=anthropic/claude-3.5-sonnet
CORS_ORIGINS=http://localhost:3002,http://localhost:3001
```

### Worker (`apps/worker/.env`):
```
NODE_ENV=development
MONGODB_URI=<same as API>
QUEUE_DRIVER=agenda
AGENDA_CONCURRENCY=5
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=<your-key>
PLATFORM_MODEL=anthropic/claude-3.5-sonnet
```

### Dashboard (`apps/dashboard/.env.local`):
```
API_URL=http://localhost:3001
NEXT_PUBLIC_API_URL=http://localhost:3001
NEXT_PUBLIC_APP_URL=http://localhost:3002
NEXT_PUBLIC_WS_URL=ws://localhost:3001
```

---

## 10. Critical Warnings — Known Landmines

| # | Warning | Impact |
|---|---------|--------|
| 1 | **WebSocket API key auth accepts ANY string** (`websocket/index.ts:32`). No DB lookup. Any value authenticates. | Security |
| 2 | **Autofix is broken** — 3 bugs cause file changes to revert after 3.5 seconds. See `AUTOFIX_FIX_PROMPT.md`. | Feature |
| 3 | **CI pipeline is entirely non-functional** — uses `npm ci` in a pnpm repo; references non-existent test scripts. No CI gate has ever passed. | Quality |
| 4 | **`deductActual()` in CreditService has no floor** — can drive balance negative silently. | Financial |
| 5 | **`WorkspaceGraphManager` is a singleton that ignores its `workspaceRoot` param after first call** — all users share one graph. | Logic |
| 6 | **`BillingService` and `AnalyticsService` are in-memory stubs** — data lost on every restart. | Architecture |
| 7 | **Cline fork dist-autofix/ artifacts are committed to git** — must be rebuilt after source changes or deploy will ship stale code. | Deployment |
| 8 | **`QUEUE_CONCURRENCY` config default is 50**; env example says 5; Render sets 5 — a bare deployment runs at 10× intended load. | Performance |
| 9 | **`POST /validate/discover` is unauthenticated** — exposes server filesystem enumeration to anyone. | Security |
| 10 | **CORS empty array = allow all origins** — if `CORS_ORIGINS` is not set in production, all cross-origin credentialed requests are permitted. | Security |
