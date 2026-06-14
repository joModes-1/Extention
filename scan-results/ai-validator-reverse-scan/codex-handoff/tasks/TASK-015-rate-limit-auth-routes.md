# TASK-015 — Apply Rate Limiting to Auth Endpoints

**Severity**: P1  
**Category**: Security  
**Effort**: S (< 1 hour)  
**Depends on**: Nothing  

---

## Context

`POST /auth/login`, `POST /auth/register`, `POST /auth/refresh`, `POST /auth/verify-email`, and `POST /auth/resend-verification` have zero rate limiting. The infrastructure exists in `middleware/rateLimit.ts` and `middleware/rateLimiter.ts` but is never applied. Brute-force attacks on login, OTP enumeration (900K possibilities), and email bombing are all unblocked.

## Exact Files and Lines to Change

**File**: `apps/api/src/routes/auth.ts`

At the top of the file, add or uncomment imports for rate limiters:

```typescript
import { ipRateLimit, globalRateLimit } from '../middleware/rateLimit';
import rateLimit from 'express-rate-limit';

// Tight limiter for auth endpoints
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,                   // 10 attempts per IP per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' } }
});

// Very tight per-email limiter for login
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => req.body?.email || req.ip,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many login attempts' } }
});
```

Apply to routes:
```typescript
router.post('/register', authRateLimit, validateRequest(registerSchema), ...)
router.post('/login', authRateLimit, loginRateLimit, validateRequest(LoginRequestSchema), ...)
router.post('/verify-email', authRateLimit, ...)
router.post('/resend-verification', authRateLimit, ...)
router.post('/refresh', authRateLimit, validateRequest(RefreshTokenSchema), ...)
router.post('/change-password', authenticate, authRateLimit, validateRequest(changePasswordSchema), ...)
```

**Also in `apps/api/src/server.ts`**: Apply global rate limit as first middleware (after helmet/cors):
```typescript
import { globalRateLimit } from './middleware/rateLimit';
// After helmet and cors:
app.use(globalRateLimit); // 5 req/sec/IP global limit
```

---

## Verification Steps

1. Send 11 POST /auth/login requests from same IP in 15 minutes → 11th returns 429
2. Send 6 login requests for same email address → 6th returns 429
3. Send 11 POST /auth/register requests → 11th returns 429
4. Legitimate login after rate limit window expires → succeeds

---

## Definition of Done

- [ ] Auth endpoints have IP-based rate limiting
- [ ] Login has additional per-email rate limiting
- [ ] Global rate limit applied in server.ts
- [ ] Build passes
- [ ] Rate limiting returns 429 with proper error shape
