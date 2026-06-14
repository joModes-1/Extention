# TASK-004 — Fix WebSocket API Key Auth (Accepts Any String)

**Severity**: P0  
**Category**: Security  
**Effort**: S (< 1 hour)  
**Depends on**: Nothing  

---

## Context

`apps/api/src/websocket/index.ts:32-36` contains:
```typescript
} else {
  socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
  socket.userPlan = 'free' as UserPlan;
}
```
When an API key is provided instead of a JWT, **no database lookup is performed**. Any arbitrary string in the `apiKey` field creates a "successful" socket connection with a fabricated userId. This bypasses authentication entirely for WebSocket connections.

## Exact File and Lines to Change

**File**: `apps/api/src/websocket/index.ts`

The WebSocket auth middleware (the `io.use()` handler, around line 15-50) has a branch for API key authentication. Find this branch.

**Current (broken) code**:
```typescript
} else if (apiKey) {
  // API key auth - simplified for WebSocket
  socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
  socket.userPlan = 'free' as UserPlan;
}
```

**Replace with**:
```typescript
} else if (apiKey) {
  try {
    const { hashApiKey } = await import('../utils/crypto');
    const hashedKey = hashApiKey(apiKey);
    const user = await User.findOne({
      'apiKeyHashes': {
        $elemMatch: {
          hash: hashedKey,
          revokedAt: { $exists: false }
        }
      },
      status: 'active'
    }).select('_id plan role status').lean();
    if (!user) {
      return next(new Error('INVALID_API_KEY'));
    }
    socket.userId = user._id.toString();
    socket.userPlan = user.plan as UserPlan;
    socket.userRole = user.role;
  } catch (err) {
    return next(new Error('AUTH_ERROR'));
  }
}
```

Also add `import { User } from '../models/User';` at the top if not already imported.

---

## Step-by-Step Implementation

1. Open `apps/api/src/websocket/index.ts`
2. Locate the `io.use(async (socket, next) => {` middleware handler
3. Find the `else if (apiKey)` branch (it will have the `apikey_user_` string)
4. Replace the branch with the DB lookup pattern above
5. Ensure `User` model is imported at the top of the file
6. Ensure `hashApiKey` utility is importable from `../utils/crypto`
7. Run `pnpm --filter @ai-validator/api build`

---

## Verification Steps

1. Connect to WebSocket with a random string as `apiKey` → confirm connection is rejected with `INVALID_API_KEY`
2. Connect to WebSocket with a valid API key (from `POST /auth/api-key`) → confirm connection succeeds
3. Confirm `socket.userId` is the real user ID, not a fabricated string
4. Connect to WebSocket with a valid JWT → confirm JWT path still works (no regression)

---

## Definition of Done

- [ ] Any arbitrary string as API key is rejected
- [ ] Valid hashed API key is accepted and populates real userId
- [ ] JWT WebSocket auth is not broken
- [ ] Build passes
