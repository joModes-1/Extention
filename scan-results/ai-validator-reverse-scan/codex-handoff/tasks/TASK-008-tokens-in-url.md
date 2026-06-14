# TASK-008 — Fix Tokens in URL on OAuth Callback

**Severity**: P0 | **Category**: Security | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/dashboard/src/app/login/success/page.tsx:22-27` reads `accessToken` and `refreshToken` from URL query parameters after a successful IDE OAuth login. The URL looks like:
`/login/success?accessToken=eyJhbGci...&refreshToken=eyJhbGci...`

JWTs in URLs appear in: browser history, server access logs (Nginx/Netlify), CDN logs, referrer headers when navigating away. Any log access = account takeover.

## Files to Change

### Option A: Short-lived opaque exchange code (recommended)

**Step 1** — API: Create a `POST /api/v1/auth/exchange-code` endpoint that:
- Generates a cryptographically random 32-byte hex code
- Stores it in MongoDB (or in-memory with 60s TTL): `{ code, accessToken, refreshToken, expiresAt: now+60s }`
- Returns `{ code }` only

**Step 2** — `apps/dashboard/src/app/login/success/page.tsx`
Change the redirect from the API to use a code, not tokens:
```typescript
// BEFORE (tokens in URL)
router.push(`/login/success?accessToken=${tokens.accessToken}&refreshToken=${tokens.refreshToken}`)

// AFTER (opaque code in URL)
const { code } = await api.post('/auth/exchange-code', { accessToken, refreshToken });
router.push(`/login/success?code=${code}`)
```

**Step 3** — `apps/dashboard/src/app/login/success/page.tsx`
Exchange the code server-side for tokens and set httpOnly cookies:
```typescript
const searchParams = useSearchParams();
const code = searchParams.get('code');
// POST to /api/auth/redeem-code to exchange code for tokens
// Set tokens in httpOnly cookies, then redirect to /dashboard
```

### Option B: Quick fix (less ideal but faster)

Set tokens via httpOnly cookies instead of URL params. In the IDE OAuth success handler, POST tokens to a `/api/auth/set-session` Next.js API route that sets `Set-Cookie: accessToken=...; HttpOnly; SameSite=Strict`.

## Verification

1. Complete IDE OAuth flow → URL at `/login/success` should NOT contain `accessToken` or `refreshToken`
2. Server access logs should not show JWT strings
3. Extension still receives tokens and can authenticate after flow completes

## Definition of Done
- [ ] No JWT in any redirect URL
- [ ] Tokens set via httpOnly cookie or exchange-code mechanism
- [ ] IDE login flow still works end-to-end
- [ ] Build passes
