# TASK-002 — Block JWT Secret Hardcoded Fallback

**Severity**: P0  
**Category**: Security  
**Effort**: S (< 30 min)  
**Depends on**: Nothing  

---

## Context

`apps/api/src/config/index.ts:53` has:
```typescript
return secret || 'development-only-default-secret-min-32-chars-long';
```
This string is committed to git and publicly visible. Any deployment where `JWT_SECRET` is unset but `NODE_ENV` is not exactly `'production'` (e.g., staging, CI, typo in env file) will use this known secret. An attacker can forge valid JWTs for any user, including admins.

## Exact File and Line

**File**: `apps/api/src/config/index.ts`  
**Line**: ~53 (inside the `jwtSecret` IIFE)

**Current code**:
```typescript
jwtSecret: (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  return secret || 'development-only-default-secret-min-32-chars-long';
})()
```

**Replace with**:
```typescript
jwtSecret: (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
  return secret;
})()
```

---

## Step-by-Step Implementation

1. Open `apps/api/src/config/index.ts`
2. Find the `jwtSecret` property (search for `'development-only-default'`)
3. Replace the entire IIFE with the pattern above
4. Update `apps/api/.env.example` to ensure `JWT_SECRET` has a clear placeholder comment:
   ```
   # Required. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   JWT_SECRET=your-strong-32-char-minimum-secret-here
   ```
5. Run `pnpm --filter @ai-validator/api build` — should succeed
6. Ensure your local `.env` has `JWT_SECRET` set before starting dev server

---

## Verification Steps

1. Unset `JWT_SECRET` in environment → start API → confirm it throws immediately at startup
2. Set `JWT_SECRET` to a 10-char string → confirm it throws with "must be at least 32 characters"
3. Set `JWT_SECRET` to a 32+ char string → confirm API starts normally
4. Issue a login request → confirm JWT is valid and can be used for authenticated calls

---

## Definition of Done

- [ ] Fallback string removed entirely
- [ ] Server throws on startup if `JWT_SECRET` unset
- [ ] Server throws on startup if `JWT_SECRET` < 32 chars
- [ ] `.env.example` updated with generation instructions
- [ ] Build passes
