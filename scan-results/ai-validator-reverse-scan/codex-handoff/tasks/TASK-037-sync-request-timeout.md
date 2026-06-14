# TASK-037 — Add Request Timeout to /validate/sync Polling Loop

**Severity**: P1 | **Category**: API | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/routes/validate.ts` — the `POST /validate/sync` handler enqueues a job and then polls MongoDB in a 200ms loop until the job completes. There is no maximum wait time. If the worker is down or the job gets stuck, the HTTP request hangs indefinitely, holding an Express worker process. Under load, this exhausts the connection pool.

## File to Change

**File**: `apps/api/src/routes/validate.ts` — the `/sync` route handler

Find the polling loop (likely a `while` loop checking `status !== 'succeeded'`):

```typescript
// BEFORE (infinite loop)
while (true) {
  await sleep(200);
  const job = await queueService.getJob(jobId);
  if (job.status === 'succeeded') break;
  if (job.status === 'failed') throw new AppError('Validation failed', 500, 'JOB_FAILED');
}

// AFTER (with timeout)
const SYNC_TIMEOUT_MS = 120_000; // 2 minutes max
const startedAt = Date.now();

while (true) {
  if (Date.now() - startedAt > SYNC_TIMEOUT_MS) {
    // Cancel the job if possible
    await queueService.cancelJob(jobId).catch(() => {});
    throw new AppError(
      'Validation timed out. Use /validate/async and poll /validate/result/:jobId instead.',
      504,
      'SYNC_TIMEOUT'
    );
  }
  await sleep(200);
  const job = await queueService.getJob(jobId);
  if (job?.status === 'succeeded') break;
  if (job?.status === 'failed') throw new AppError('Validation failed', 500, 'JOB_FAILED');
  if (job?.status === 'canceled') throw new AppError('Validation was cancelled', 409, 'JOB_CANCELLED');
}
```

Also add a `SYNC_TIMEOUT_MS` environment variable so it can be tuned:
```typescript
const SYNC_TIMEOUT_MS = parseInt(process.env.SYNC_TIMEOUT_MS || '120000', 10);
```

## Verification

1. Kill all workers while `/validate/sync` is in flight → returns 504 after 2 minutes
2. Normal validation completes within 2 minutes → returns 200 normally
3. Long-running validation job (> 2 min) → client instructed to use async mode instead

## Definition of Done
- [ ] Polling loop has a maximum wait (default 120s, configurable)
- [ ] Timeout returns 504 with message directing client to async mode
- [ ] Job is cancelled when timeout fires
- [ ] Build passes
