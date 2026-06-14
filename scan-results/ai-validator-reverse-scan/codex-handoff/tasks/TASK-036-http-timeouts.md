# TASK-036 — Add Timeouts to PesaPal and AI HTTP Calls

**Severity**: P1 | **Category**: API | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/services/PesaPalService.ts` — `pesapalFetch()` uses raw `https.request()` with no timeout. If PesaPal is slow, the request hangs indefinitely, blocking an Express worker process. Similarly, `apps/api/src/routes/agent.ts` — the `fetch()` call to the AI provider platform has no timeout.

## Files to Change

### File 1: `apps/api/src/services/PesaPalService.ts`

Find the `pesapalFetch()` function. Add a timeout to the `https.request()` options:

```typescript
const options = {
  hostname: ...,
  path: ...,
  method: ...,
  headers: ...,
  timeout: 10000,  // 10 seconds — ADD THIS
};

const req = https.request(options, (res) => { ... });

// Also handle the timeout event:
req.on('timeout', () => {
  req.destroy(new Error('PesaPal request timed out after 10 seconds'));
});

req.on('error', (err) => {
  reject(err);
});
```

### File 2: `apps/api/src/routes/agent.ts`

Find the `fetch()` call to the AI provider (OpenAI/OpenRouter format). Add an AbortController timeout:

```typescript
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 seconds for AI

try {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ... },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  clearTimeout(timeoutId);
  // ... rest of handler
} catch (err) {
  clearTimeout(timeoutId);
  if ((err as any).name === 'AbortError') {
    throw new AppError('AI provider request timed out', 504, 'AI_TIMEOUT');
  }
  throw err;
}
```

### File 3: Check orchestrator for AI calls

Search `apps/api/src/orchestrator/` for other `fetch()` or `axios()` calls to AI providers and apply the same AbortController pattern with a 30-second timeout.

## Verification

1. Point `PLATFORM_BASE_URL` to a slow/unreachable endpoint → request times out after 30s with 504, not hangs forever
2. PesaPal timeout: mock PesaPal to be slow → request times out after 10s

## Definition of Done
- [ ] PesaPal fetch has 10-second timeout
- [ ] AI provider fetch has 30-second timeout
- [ ] Timeouts return appropriate 504 error to client
- [ ] Build passes
