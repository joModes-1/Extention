# TASK-033 — Create apps/worker/.env.example

**Severity**: P1 | **Category**: Ops | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/.env.example` and `apps/dashboard/.env.example` exist, but there is no `apps/worker/.env.example`. The worker requires its own set of environment variables that differ from the API. New operators have no reference for required worker configuration.

## File to Create

**File**: `apps/worker/.env.example`

```bash
# ─── Database ────────────────────────────────────────────────────────────────
# Same MongoDB Atlas URI as the API. Worker uses the same DB for job queue.
MONGODB_URI=mongodb+srv://user:password@cluster.mongodb.net/ai_validator

# ─── Queue (Agenda.js + MongoDB) ─────────────────────────────────────────────
# Queue driver. Must be 'agenda'. Do NOT change to bullmq — redis not in stack.
QUEUE_DRIVER=agenda

# Number of concurrent jobs this worker process handles simultaneously.
# Render sets this to 5. Default in code is 50 (wrong) — always set this explicitly.
AGENDA_CONCURRENCY=5

# How often Agenda polls MongoDB for new jobs. Lower = faster pickup, more DB load.
AGENDA_POLL_INTERVAL=1 second

# ─── AI Provider ─────────────────────────────────────────────────────────────
# The worker runs AI validation — it needs the same AI provider config as the API.
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=your-openrouter-or-anthropic-key
PLATFORM_BASE_URL=https://openrouter.ai/api/v1
PLATFORM_MODEL=anthropic/claude-3.5-sonnet

# Direct Anthropic key (used by some validator plugins)
ANTHROPIC_API_KEY=sk-ant-api03-your-key-here

# ─── Cache ───────────────────────────────────────────────────────────────────
# Override disk cache directory. Must match what the API uses if on shared storage.
# If API and workers are on separate machines, use a shared NFS/PVC mount.
# DISK_CACHE_DIR=/var/cache/villa-validations

# ─── Validator config ────────────────────────────────────────────────────────
# Comma-separated list of validator IDs to disable on this worker.
# DISABLED_VALIDATORS=eslint,tree-sitter

# ─── Logging ─────────────────────────────────────────────────────────────────
NODE_ENV=production
LOG_LEVEL=info
# QUIET_LOGS=1
```

## Verification

1. File exists at `apps/worker/.env.example`
2. New developer can copy and fill it to run the worker locally
3. All variable names match what `apps/api/src/config/index.ts` actually reads

## Definition of Done
- [ ] `apps/worker/.env.example` created with all required variables
- [ ] Variables documented with comments explaining purpose
- [ ] `AGENDA_CONCURRENCY` explicitly documented with warning about the default-50 code bug
