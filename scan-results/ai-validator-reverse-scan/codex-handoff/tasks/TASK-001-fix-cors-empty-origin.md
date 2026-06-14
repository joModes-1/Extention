# TASK-001 — Fix CORS: Empty Array Reflects All Origins

**Severity**: P0  
**Category**: Security  
**Effort**: S (< 1 hour)  
**Depends on**: Nothing  

---

## Context

When `CORS_ORIGINS` env var is unset, `parseCorsOrigins()` returns `[]`. Passing `{ origin: [] }` to the `cors` npm package causes it to **reflect any incoming `Origin` header** back as `Access-Control-Allow-Origin`. Combined with `credentials: true`, this is the most dangerous CORS configuration possible — any website can make authenticated cross-origin requests to the API.

## Exact Files and Lines to Change

### File 1: `apps/api/src/config/index.ts`

Find the `parseCorsOrigins` function or where `CORS_ORIGINS` is read. Add a production guard.

**Current pattern** (around line 31):
```typescript
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(o => o.trim())
  : [];
```

**Replace with**:
```typescript
const corsOrigins = (() => {
  const raw = process.env.CORS_ORIGINS;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('CORS_ORIGINS must be set in production');
    }
    return ['http://localhost:3002', 'http://localhost:3001'];
  }
  return raw.split(',').map(o => o.trim()).filter(Boolean);
})();
```

---

## Step-by-Step Implementation

1. Open `apps/api/src/config/index.ts`
2. Locate the `CORS_ORIGINS` parsing logic
3. Replace with the pattern above
4. Open `apps/api/src/server.ts` — confirm the `cors()` call passes `config.api.corsOrigins`
5. No other files need changes

---

## Verification Steps

1. Start API without `CORS_ORIGINS` set and `NODE_ENV=production` → confirm server throws at startup
2. Start API without `CORS_ORIGINS` set and `NODE_ENV=development` → confirm server starts with localhost defaults
3. Start API with `CORS_ORIGINS=http://localhost:3002` → confirm that value is used
4. Use curl to send a cross-origin request with `Origin: https://evil.com` → confirm 403 / no ACAO header

---

## Stop Conditions

- Do NOT change the `cors` package configuration in `server.ts` — only change the origin list construction
- Do NOT use `origin: false` as the fallback — this breaks all requests. Use the localhost defaults for dev.

---

## Definition of Done

- [ ] Production startup throws if `CORS_ORIGINS` unset
- [ ] Development startup uses localhost default
- [ ] `pnpm --filter @ai-validator/api build` passes (no TypeScript errors)
- [ ] Manual curl test confirms origin rejection
