# TASK-003 — Block API_KEY_HASH_SECRET Hardcoded Fallback

**Severity**: P0 | **Category**: Security | **Effort**: S | **Depends on**: TASK-002

---

## Context

`apps/api/src/utils/crypto.ts:3`:
```typescript
const API_KEY_HASH_SECRET = process.env.API_KEY_HASH_SECRET || process.env.JWT_SECRET || 'default-secret-change-in-production';
```
This triple-fallback means: if neither `API_KEY_HASH_SECRET` nor `JWT_SECRET` is set, all HMAC hashes of API keys are produced with the known string `'default-secret-change-in-production'`. Anyone who knows this string can precompute the HMAC hash of any API key string and perform a lookup attack against the `apiKeyHashes` array in MongoDB.

## File and Line

**File**: `apps/api/src/utils/crypto.ts:3`

**Current**:
```typescript
const API_KEY_HASH_SECRET = process.env.API_KEY_HASH_SECRET || process.env.JWT_SECRET || 'default-secret-change-in-production';
```

**Replace with**:
```typescript
const API_KEY_HASH_SECRET = (() => {
  const secret = process.env.API_KEY_HASH_SECRET;
  if (!secret) {
    throw new Error('API_KEY_HASH_SECRET environment variable is required. Generate: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
  return secret;
})();
```

Also update `apps/api/.env.example` to document this variable:
```
# Required. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
API_KEY_HASH_SECRET=your-64-char-hex-string-here
```

## Verification

1. Unset `API_KEY_HASH_SECRET` → server throws at startup with clear message
2. Set `API_KEY_HASH_SECRET` → server starts, API key generation and verification work normally
3. `pnpm --filter @ai-validator/api build` passes

## Definition of Done
- [ ] Fallback string removed
- [ ] Server throws at startup if `API_KEY_HASH_SECRET` unset
- [ ] `.env.example` updated
- [ ] Build passes
