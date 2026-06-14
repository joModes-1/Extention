# TASK-034 — Fix QUEUE_CONCURRENCY Default (50 → 5)

**Severity**: P1 | **Category**: Ops | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/config/index.ts:66` — `parseInt(process.env.QUEUE_CONCURRENCY || '50')`. The `.env.example` shows `5`, Render sets `AGENDA_CONCURRENCY=5`, and PM2 ecosystem sets `AGENDA_CONCURRENCY=5`. But the code default is `50`. A bare deployment without any env set runs at 10× intended throughput — 50 concurrent AI calls will exhaust API rate limits and MongoDB connections within seconds.

Also: the config variable is `QUEUE_CONCURRENCY` but deployment configs set `AGENDA_CONCURRENCY` — these are two different variable names.

## Files to Change

### File 1: `apps/api/src/config/index.ts`

```typescript
// BEFORE
queueConcurrency: parseInt(process.env.QUEUE_CONCURRENCY || '50'),

// AFTER
queueConcurrency: parseInt(process.env.QUEUE_CONCURRENCY || process.env.AGENDA_CONCURRENCY || '5'),
```

Change default from `'50'` to `'5'`. Also accept `AGENDA_CONCURRENCY` as an alias (since Render/PM2 already use that name).

### File 2: `apps/api/.env.example`

```bash
# Concurrent validation jobs. Default: 5. Max recommended: 10 per process.
QUEUE_CONCURRENCY=5
```

### File 3: `apps/worker/worker.ts` (wherever Agenda concurrency is set)

Verify that the worker's Agenda concurrency is set from `AGENDA_CONCURRENCY` env var. If it reads `QUEUE_CONCURRENCY`, update it to read the correct variable.

```typescript
// Should be:
agenda.defaultConcurrency(parseInt(process.env.AGENDA_CONCURRENCY || process.env.QUEUE_CONCURRENCY || '5', 10));
```

## Verification

1. Start API/worker with no env vars set → `queueConcurrency = 5` (not 50)
2. Set `AGENDA_CONCURRENCY=10` → reads as 10
3. Set `QUEUE_CONCURRENCY=8` → reads as 8
4. Render deployment (which sets `AGENDA_CONCURRENCY=5`) behaves correctly

## Definition of Done
- [ ] Default changed from 50 to 5
- [ ] Both `QUEUE_CONCURRENCY` and `AGENDA_CONCURRENCY` accepted
- [ ] `.env.example` updated
- [ ] Worker reads consistent value
- [ ] Build passes
