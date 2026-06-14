# TASK-017 — Implement Refresh Token Rotation

**Severity**: P1 | **Category**: Security | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/api/src/routes/auth.ts:277` — the `POST /auth/refresh` endpoint issues a new access token from a valid refresh token, but does NOT invalidate or replace the refresh token. A stolen refresh token remains valid for its full 7-day lifetime with no way to revoke it.

## Approach: Version counter in MongoDB

No blocklist table needed. Add a `refreshTokenVersion` counter to the User model. The refresh token payload includes the version. On each refresh, the version is incremented — old tokens with stale versions are rejected.

### Step 1: Add field to User model

**File**: `apps/api/src/models/User.ts`

```typescript
refreshTokenVersion: { type: Number, default: 0 },
```

### Step 2: Include version in refresh token when signing

**File**: `apps/api/src/routes/auth.ts`

In the three places that sign refresh tokens (`/verify-email`, `/login`, `/refresh`):
```typescript
// BEFORE
const refreshToken = jwt.sign(
  { sub: user.id, type: 'refresh' },
  config.auth.jwtSecret,
  { expiresIn: config.auth.refreshExpiry }
);

// AFTER
const refreshToken = jwt.sign(
  { sub: user.id, type: 'refresh', version: user.refreshTokenVersion },
  config.auth.jwtSecret,
  { expiresIn: config.auth.refreshExpiry }
);
```

### Step 3: Validate version and rotate on use

**File**: `apps/api/src/routes/auth.ts` — `POST /refresh` handler

```typescript
const decoded = jwt.verify(refreshToken, config.auth.jwtSecret, { algorithms: ['HS256'] }) as any;
if (decoded.type !== 'refresh') throw new AppError('Invalid token type', 401, 'INVALID_TOKEN');

const user = await User.findById(decoded.sub);
if (!user || user.status !== 'active') throw new AppError('User not found', 401, 'USER_NOT_FOUND');

// Validate version
if (decoded.version !== user.refreshTokenVersion) {
  throw new AppError('Refresh token has been invalidated', 401, 'TOKEN_REVOKED');
}

// Rotate: increment version so old token is now invalid
await User.updateOne({ _id: user._id }, { $inc: { refreshTokenVersion: 1 } });
const updatedUser = await User.findById(user._id);

// Issue new access token AND new refresh token
const newAccessToken = jwt.sign(...);
const newRefreshToken = jwt.sign(
  { sub: user.id, type: 'refresh', version: updatedUser!.refreshTokenVersion },
  config.auth.jwtSecret,
  { expiresIn: config.auth.refreshExpiry }
);

return res.json({ success: true, data: { accessToken: newAccessToken, refreshToken: newRefreshToken } });
```

### Step 4: Update extension to handle new refresh token in response

**File**: `extensions/vscode/src/auth/AuthManager.ts`

The `refreshWithLock()` method calls `POST /auth/refresh` and stores the returned `accessToken`. Update it to also store the returned `refreshToken`:
```typescript
const data = await response.data;
await this.secretsManager.storeAccessToken(data.accessToken);
if (data.refreshToken) {
  await this.secretsManager.storeRefreshToken(data.refreshToken);
}
```

## Verification

1. Get refresh token via login
2. Use refresh token → get new access token AND new refresh token
3. Use the OLD refresh token again → 401 TOKEN_REVOKED
4. Use the NEW refresh token → works
5. On account disable, all refresh tokens are invalidated (version mismatch on next use since status check fails)

## Definition of Done
- [ ] `refreshTokenVersion` field added to User model
- [ ] Version included in refresh token payload at signing
- [ ] Refresh endpoint validates version and increments on use
- [ ] Both new access token and new refresh token returned
- [ ] Extension stores new refresh token on each refresh call
- [ ] Build passes
