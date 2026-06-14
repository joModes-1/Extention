# TASK-029 — Remove NEXT_PUBLIC_API_KEY Hardcoded Fallback

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/dashboard/src/lib/api-config.ts:10` — `API_KEY` falls back to `'dashboard-key'` when `NEXT_PUBLIC_API_KEY` is not set. This hardcoded string is sent as an `X-API-Key` header on every dashboard API request. Any attacker who knows this string has a valid API key for every dashboard API call.

## File and Line

**File**: `apps/dashboard/src/lib/api-config.ts:10`

**Current**:
```typescript
const API_KEY = process.env.NEXT_PUBLIC_API_KEY || 'dashboard-key';
```

**Replace with**:
```typescript
const API_KEY = process.env.NEXT_PUBLIC_API_KEY;
if (!API_KEY && process.env.NODE_ENV === 'production') {
  throw new Error('NEXT_PUBLIC_API_KEY is required in production');
}
```

Or if this key is no longer needed (dashboard uses JWT auth via cookies), remove it entirely:
```typescript
// Remove API_KEY from request headers — dashboard authenticates via accessToken cookie + JWT
```

First determine: does the dashboard API need an `X-API-Key` header at all? If the Express API accepts JWT via cookie (which it does via `authenticate` middleware reading `cookie.accessToken`), then the dashboard does not need a separate API key.

If the API key is genuinely needed, generate a real one via `POST /auth/api-key` and store in Netlify environment variables.

## Verification

1. If removing entirely: dashboard requests still succeed with JWT cookie auth
2. If keeping: `NEXT_PUBLIC_API_KEY` unset in production → startup/build error
3. `'dashboard-key'` string does not appear in any deployed bundle

## Definition of Done
- [ ] Hardcoded `'dashboard-key'` fallback removed
- [ ] Either: production throws if unset, OR: header removed entirely
- [ ] Dashboard API calls still work (via JWT cookie auth)
- [ ] Build passes
