# Operations Document — Villa Code (AI Validator)

> Evidence source: discovery phase 01. Scan date 2026-06-12.

---

## 1. Deployment Architecture

| Service | Host | Config File | Start Command |
|---------|------|------------|---------------|
| API | Render.com (web service) | `render.yaml` | `node apps/api/dist/server.js` |
| Worker ×3 | Render.com (worker services) | `render.yaml` | `node apps/worker/dist/worker.js` |
| Dashboard | Netlify | `netlify.toml` | Next.js SSR via `@netlify/plugin-nextjs` |

**Render build command** (both API and workers):
```bash
pnpm install --no-frozen-lockfile && \
pnpm -r --filter=@ai-validator/shared --filter=@ai-validator/validator-sdk --filter=@ai-validator/api run build && \
pnpm -r --filter=@ai-validator/worker run build
```

**Render source branch**: `Dashboard` (NOT `main` or `master` — declared in `render.yaml`). Verify this is intentional.

**Netlify build command**:
```bash
pnpm install --no-frozen-lockfile && pnpm --filter ai-validator-dashboard build
```

**PM2 (local/self-hosted)**:
```bash
pm2 start ecosystem.config.js               # 1 API + 1 Worker
WORKER_REPLICAS=5 pm2 start ecosystem.config.js  # 1 API + 5 Workers
```

---

## 2. Environment Variables — Complete List Per Service

### API (`apps/api`)

| Variable | Required | Default | Notes |
|----------|---------|---------|-------|
| `NODE_ENV` | Yes | — | Set to `production` on Render |
| `PORT` | Yes | 3001 (code) | Render sets `3000` |
| `MONGODB_URI` | Yes | localhost fallback (warn only) | Atlas URI |
| `DB_NAME` | No | `ai_validator` | |
| `JWT_SECRET` | Yes in prod | known fallback in dev | Must be ≥32 chars |
| `JWT_EXPIRY` | No | `30m` | |
| `REFRESH_EXPIRY` | No | `7d` | |
| `API_KEY_HASH_SECRET` | Yes | known fallback | Must set to prevent API key hash compromise |
| `API_BASE_URL` | No | `http://localhost:3001` | |
| `API_VERSION` | No | `v1` | |
| `CORS_ORIGINS` | **Yes in prod** | empty (allows all — P0 bug) | Comma-separated origin list |
| `PLATFORM_PROVIDER` | No | `openrouter` | `openrouter` or `anthropic` |
| `PLATFORM_API_KEY` | Yes | — | OpenRouter or Anthropic key |
| `PLATFORM_BASE_URL` | No | `https://openrouter.ai/api/v1` | |
| `PLATFORM_MODEL` | No | `anthropic/claude-3.5-sonnet` | |
| `ANTHROPIC_API_KEY` | No | — | Direct Anthropic key (for validators) |
| `OPENAI_API_KEY` | No | — | Optional |
| `GEMINI_API_KEY` | No | — | Optional |
| `GROQ_API_KEY` | No | — | Optional |
| `SMTP_HOST` | No | — | If unset, email silently fails |
| `SMTP_PORT` | No | `587` | |
| `SMTP_USER` | No | — | |
| `SMTP_PASS` | No | — | |
| `SMTP_FROM` | No | `SMTP_USER` | |
| `PESAPAL_CONSUMER_KEY` | No | — | Required for payments |
| `PESAPAL_CONSUMER_SECRET` | No | — | |
| `PESAPAL_IPN_URL` | No | — | Public URL for PesaPal callbacks |
| `PESAPAL_ENV` | No | sandbox | Set `production` for live payments |
| `DASHBOARD_URL` | No | `http://localhost:3001` | Payment redirect URL |
| `GITHUB_APP_ID` | No | — | Required for GitHub PR review |
| `GITHUB_APP_PRIVATE_KEY` | No | — | |
| `GITHUB_WEBHOOK_SECRET` | No | — | |
| `QUEUE_DRIVER` | No | `agenda` | |
| `QUEUE_CONCURRENCY` | No | **50 (code default — should be 5)** | |
| `MAX_JOBS` | No | `100` | |
| `RETRY_ATTEMPTS` | No | `3` | |
| `DISK_CACHE_DIR` | No | `.cache/validations/` | Override for multi-host (NFS/PVC) |
| `DISABLED_VALIDATORS` | No | — | Comma-separated validator IDs |
| `LOG_LEVEL` | No | `info` | |
| `QUIET_LOGS` | No | — | `1` or `true` suppresses debug logs |
| `FEATURE_AI_VALIDATION` | No | `true` | |
| `FEATURE_BATCH_VALIDATION` | No | `true` | |
| `FEATURE_REALTIME_UPDATES` | No | `true` | |

### Worker (`apps/worker`) — No `.env.example` exists (P1 gap)

| Variable | Notes |
|----------|-------|
| `MONGODB_URI` | Same as API |
| `QUEUE_DRIVER` | `agenda` |
| `AGENDA_CONCURRENCY` | `5` (Render sets this; code default is `50`) |
| `AGENDA_POLL_INTERVAL` | `1 second` |
| `PLATFORM_PROVIDER`, `PLATFORM_API_KEY`, `PLATFORM_MODEL` | Same as API |
| `DISK_CACHE_DIR` | Same mount point as API if shared filesystem |

### Dashboard (`apps/dashboard`)

| Variable | Notes |
|----------|-------|
| `API_URL` | Server-side API URL (e.g., `https://extention-4ky7.onrender.com`) |
| `NEXT_PUBLIC_API_URL` | Client-side API URL |
| `NEXT_PUBLIC_APP_URL` | Dashboard's own URL |
| `NEXT_PUBLIC_WS_URL` | WebSocket URL |
| `NEXT_PUBLIC_API_KEY` | **Falls back to `'dashboard-key'` if unset — P1 security issue** |

---

## 3. Infrastructure Dependencies

| Dependency | Type | Provider | Notes |
|-----------|------|---------|-------|
| MongoDB | Database + job queue | MongoDB Atlas | Cluster: `villa-cluster.oiik8cf.mongodb.net` (do not expose publicly) |
| Filesystem | DiskCache | Render ephemeral disk | Cache lost between deploys; not shared between worker instances |
| PesaPal | Payment gateway | PesaPal.com | East Africa only |
| SMTP | Email | External SMTP server | Not configured in any deployment config |

**No Redis.** README says Redis — this is wrong. Redis is not in any package.json.

---

## 4. Monitoring & Logging

### Logging (Winston)

- Config: `apps/api/src/config/logger.ts`
- Transports: Console (colorized, with timestamps) + File (`logs/error.log`, `logs/combined.log`)
- `logs/` directory is at repo root — may be committed to git (P2 risk — check `git ls-files logs/`)
- Log level: `LOG_LEVEL` env; `QUIET_LOGS=1` raises console threshold to `warn`
- Morgan HTTP access logs write to Winston (combined format)

### Prometheus (`monitoring/prometheus.yml`)

Prometheus scrape config exists. Custom metrics not confirmed in API source. Alert rules in `monitoring/alerts/application.yml` reference `bullmq_*` metrics that **will never fire** (implementation uses Agenda). All worker queue alerts are dead.

**No Grafana dashboard confirmed.**

---

## 5. Development Workflow

```bash
# 1. Install
pnpm install

# 2. Copy and fill env files
cp apps/api/.env.example apps/api/.env
cp apps/dashboard/.env.example apps/dashboard/.env.local
# Create apps/worker/.env manually (no .env.example exists)

# 3. Start API (hot reload)
pnpm --filter @ai-validator/api dev   # port 3001

# 4. Start worker (separate terminal)
pnpm --filter @ai-validator/worker dev

# 5. Start dashboard (separate terminal)
pnpm --filter ai-validator-dashboard dev   # port 3002

# 6. Build extension for development
pnpm --filter villa-code watch   # webpack watch mode
# Then press F5 in VS Code with extensions/vscode/ folder open
```

---

## 6. Build Process

```bash
# Full monorepo build (respects Turborepo dependency order)
pnpm build

# Build order enforced by Turborepo:
# 1. packages/shared
# 2. packages/validator-sdk
# 3. packages/validators
# 4. apps/api
# 5. apps/worker  (depends on api build)
# 6. extensions/vscode  (webpack)
# 7. apps/dashboard  (next build)

# Rebuild cline-main autofix bundle (manual, not in Turborepo pipeline)
cd cline-main/cline-main && npm run build:autofix
```

---

## 7. Known Operational Gaps

| Gap | Severity | Impact |
|----|---------|--------|
| Worker has no `.env.example` | P1 | New operators misconfigure workers |
| `QUEUE_CONCURRENCY` defaults to 50 | P1 | 10× intended load without configuration |
| CI pipeline non-functional (npm vs pnpm) | P0 | No automated quality gate |
| Committed `.vsix` binaries (13 files) | P1 | Repo bloat, binary diffs |
| Cline dist-autofix committed to git | P0 | Stale builds shipped if source changed without rebuild |
| No worker `.env.example` | P1 | Operator confusion |
| Port inconsistency (3001 code, 3000 Render) | P1 | Broken local dev without explicit PORT env |
| Logs directory may be git-tracked | P2 | PII/user data in version history |
| Monitoring alerts reference non-existent BullMQ metrics | P2 | Dead worker queue monitoring |
| No incident response runbook | P1 | No documented recovery procedures |
| No password reset endpoint | P1 | Users locked out if password forgotten |
