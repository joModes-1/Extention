# TASK-014 — Hash emailVerificationCode Before Storing

**Severity**: P0 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/models/User.ts:82` stores `emailVerificationCode` as a plaintext 6-digit string. Any exfiltration of the `users` collection exposes valid OTPs for active registrations, enabling account takeover without email access.

## Files to Change

### File 1: `apps/api/src/routes/auth.ts`

Every place a verification code is generated and stored (lines ~57, ~182, ~215), hash it before saving:

```typescript
import { createHash } from 'crypto';

function hashOtp(otp: string): string {
  return createHash('sha256').update(otp).digest('hex');
}

// When generating and storing the code:
const code = crypto.randomInt(100000, 1000000).toString(); // also fixes TASK-018
const codeHash = hashOtp(code);

user.emailVerificationCode = codeHash;  // store hash, not plaintext
user.emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
await user.save();

// Send the PLAINTEXT code to the user's email (this is correct)
await emailService.sendVerificationCode(user.email, code);
```

### File 2: `apps/api/src/routes/auth.ts` — verification endpoint

Where the submitted code is compared to the stored code (the `POST /verify-email` handler), hash the submitted code before comparing:

```typescript
// BEFORE
if (user.emailVerificationCode !== req.body.code) {
  throw new AppError('Invalid code', 400, 'INVALID_CODE');
}

// AFTER
const submittedHash = hashOtp(req.body.code);
if (user.emailVerificationCode !== submittedHash) {
  throw new AppError('Invalid code', 400, 'INVALID_CODE');
}
```

### Note on existing users

Users who registered before this fix but haven't verified yet will have plaintext codes in the DB. Their verification will fail (hash won't match plaintext). Options:
1. After deploy, let them use "resend verification" — the new resend will store a hashed code
2. Or run a one-time script to hash all existing plaintext codes

## Verification

1. Register a new user → `emailVerificationCode` in MongoDB is a 64-char hex hash, not 6 digits
2. Submit correct 6-digit code via `POST /verify-email` → account verified
3. Submit wrong code → 400 INVALID_CODE
4. Try using the hash directly as the code → 400 INVALID_CODE (hash of hash won't match)

## Definition of Done
- [ ] OTP stored as SHA-256 hash in all write paths
- [ ] Verification comparison hashes the submitted code
- [ ] Also applies TASK-018 (use `crypto.randomInt` instead of `Math.random`)
- [ ] Build passes
