# TASK-020 — Fix MONGODB_URI: Throw if Unset in Production

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/config/index.ts:16-18` — when `MONGODB_URI` is not set in production, the config only emits a `console.warn` and falls back to `mongodb://localhost:27017/ai_validator`. In a cloud deployment (Render), localhost MongoDB does not exist — the server starts, accepts requests, and all DB operations fail at runtime with confusing errors rather than failing fast at startup.

## File to Change

**File**: `apps/api/src/config/index.ts` (around line 16-18)

**Current**:
```typescript
mongoUri: process.env.MONGODB_URI || (() => {
  console.warn('MONGODB_URI not set, using localhost');
  return 'mongodb://localhost:27017/ai_validator';
})(),
```

**Replace with**:
```typescript
mongoUri: (() => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MONGODB_URI environment variable is required in production');
    }
    console.warn('⚠️  MONGODB_URI not set — using localhost fallback (development only)');
    return 'mongodb://localhost:27017/ai_validator';
  }
  return uri;
})(),
```

## Verification

1. Unset `MONGODB_URI` + `NODE_ENV=production` → server throws at startup
2. Unset `MONGODB_URI` + `NODE_ENV=development` → server starts with warning, uses localhost
3. Set `MONGODB_URI` → server starts normally

## Definition of Done
- [ ] Production startup throws if `MONGODB_URI` unset
- [ ] Development still falls back to localhost with a warning
- [ ] Build passes
