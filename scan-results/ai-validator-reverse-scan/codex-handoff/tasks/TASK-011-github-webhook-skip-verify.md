# TASK-011 — Block GITHUB_WEBHOOK_SKIP_VERIFY in Production

**Severity**: P0 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/integrations/github-pr-review/webhook-router.ts:101` checks `GITHUB_WEBHOOK_SKIP_VERIFY=true` and skips HMAC signature verification with only a `logger.warn`. In production, a forged `pull_request` event can trigger AI reviews and exfiltrate repository code.

## File and Line

**File**: `apps/api/src/integrations/github-pr-review/webhook-router.ts` (around line 95-105)

Find the section that handles `GITHUB_WEBHOOK_SKIP_VERIFY`. It looks like:
```typescript
if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true') {
  logger.warn('⚠️  Webhook signature verification is DISABLED');
  // proceeds without verifying
}
```

**Replace with**:
```typescript
if (process.env.GITHUB_WEBHOOK_SKIP_VERIFY === 'true') {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'GITHUB_WEBHOOK_SKIP_VERIFY cannot be enabled in production. ' +
      'Remove this environment variable or set NODE_ENV to development.'
    );
  }
  logger.warn('⚠️  Webhook signature verification is DISABLED — development only');
}
```

This throw happens at app startup when the webhook router is created (inside `createWebhookRouter()`), not per-request — so it will prevent the server from starting if misconfigured.

## Verification

1. Set `GITHUB_WEBHOOK_SKIP_VERIFY=true` + `NODE_ENV=production` → server startup throws
2. Set `GITHUB_WEBHOOK_SKIP_VERIFY=true` + `NODE_ENV=development` → server starts with warning
3. `GITHUB_WEBHOOK_SKIP_VERIFY` unset → server starts normally, verification is active

## Definition of Done
- [ ] Production startup throws if `SKIP_VERIFY=true`
- [ ] Development still allows the flag with a warning
- [ ] Build passes
