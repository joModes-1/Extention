# TASK-027 — Fix Refresh Endpoint to Check User Status

**Severity**: P1 | **Category**: Auth | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/routes/auth.ts:321` — `POST /auth/refresh` fetches the user by ID but does not check `user.status`. A disabled or deleted account can use a valid refresh token to continuously receive new access tokens for the token's 7-day lifetime.

## File and Line

**File**: `apps/api/src/routes/auth.ts` (the `/refresh` handler, around line 314-330)

After `User.findById(decoded.sub)`, add a status check:

```typescript
const user = await User.findById(decoded.sub);
if (!user) {
  throw new AppError('User not found', 401, 'USER_NOT_FOUND');
}

// ADD THIS:
if (user.status !== 'active') {
  throw new AppError('Account is disabled', 403, 'ACCOUNT_DISABLED');
}

// ... rest of token issuance
```

## Verification

1. Disable a user account via admin (`PATCH /admin/users/:id` or direct DB update to `status: 'disabled'`)
2. Use that user's valid refresh token → should return 403 ACCOUNT_DISABLED
3. Normal active user refresh still works → 200

## Definition of Done
- [ ] Status check added after `User.findById` in refresh handler
- [ ] Disabled/deleted accounts cannot refresh tokens
- [ ] Build passes
