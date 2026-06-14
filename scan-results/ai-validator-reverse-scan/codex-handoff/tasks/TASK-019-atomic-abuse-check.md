# TASK-019 — Replace TOCTOU Abuse Check with Atomic Method

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/middleware/abuseProtection.ts:28-53` calls `checkAbuse()` and `registerDevice()` as two separate async operations. The atomic `checkAndRegisterDevice()` method exists in `AbuseProtectionService` but is not used. Under concurrent load, two simultaneous requests from the same new device can both pass the device-count check and both register, exceeding the 5-device limit.

## File to Change

**File**: `apps/api/src/middleware/abuseProtection.ts`

Find the section that calls `checkAbuse` then `registerDevice` separately:

```typescript
// BEFORE (non-atomic, TOCTOU)
const abuseCheck = await abuseProtectionService.checkAbuse({ userId, ipAddress, userAgent, extensionId });
if (!abuseCheck.allowed) {
  return res.status(403).json({ ... });
}
await abuseProtectionService.registerDevice({ userId, ipAddress, userAgent, extensionId });
```

**Replace with**:
```typescript
// AFTER (atomic)
const result = await abuseProtectionService.checkAndRegisterDevice({
  userId,
  ipAddress,
  userAgent,
  extensionId
});
if (!result.allowed) {
  return res.status(403).json({
    success: false,
    error: { code: 'ABUSE_DETECTED', message: result.reason || 'Request blocked' }
  });
}
```

Verify that `checkAndRegisterDevice` in `AbuseProtectionService.ts` returns `{ allowed: boolean, reason?: string }` — check the method signature and adjust if it returns a different shape.

## Verification

1. Send 5 concurrent requests from a new device for the same user → device registered exactly once
2. Send a 6th request → blocked (device count = 5 = MAX_DEVICES_PER_USER)
3. Normal single requests continue to work
4. Build passes

## Definition of Done
- [ ] Middleware uses `checkAndRegisterDevice()` instead of separate calls
- [ ] No regression on normal abuse check flow
- [ ] Build passes
