# TASK-012 — Migrate Legacy Plaintext API Keys to Hashed

**Severity**: P0 | **Category**: DataIntegrity / Security | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/api/src/models/User.ts:68` defines `apiKeys: [{ type: String }]` which stores raw plaintext API keys. `apps/api/src/middleware/auth.ts:49-55` queries `{ apiKeys: apiKey }` — a direct plaintext lookup. Any MongoDB read access yields working API keys.

## Files to Change

### Step 1: Write migration script

**File**: `apps/api/src/scripts/migrate-api-keys.ts`

```typescript
import { connectDatabase, closeDatabase } from '../config/database';
import { User } from '../models/User';
import { hashApiKey } from '../utils/crypto';

async function run() {
  await connectDatabase();
  const users = await User.find({ apiKeys: { $exists: true, $not: { $size: 0 } } });
  console.log(`Found ${users.length} users with legacy plaintext API keys`);

  let migrated = 0;
  for (const user of users) {
    if (!user.apiKeys || user.apiKeys.length === 0) continue;
    for (const plainKey of user.apiKeys) {
      // Check if this key is already in apiKeyHashes
      const hash = hashApiKey(plainKey);
      const alreadyHashed = user.apiKeyHashes?.some(k => k.hash === hash);
      if (!alreadyHashed) {
        user.apiKeyHashes = user.apiKeyHashes || [];
        user.apiKeyHashes.push({
          hash,
          createdAt: new Date(),
          lastUsedAt: null,
          name: 'migrated-legacy-key'
        });
      }
    }
    // Clear the plaintext array
    user.apiKeys = [];
    await user.save();
    migrated++;
  }
  console.log(`Migrated ${migrated} users. All legacy plaintext keys removed.`);
  await closeDatabase();
  process.exit(0);
}
run().catch(err => { console.error(err); process.exit(1); });
```

Add script to `apps/api/package.json`:
```json
"migrate-api-keys": "ts-node src/scripts/migrate-api-keys.ts"
```

### Step 2: Remove plaintext lookup from auth middleware

**File**: `apps/api/src/middleware/auth.ts` (around line 49-55)

```typescript
// BEFORE
const user = await User.findOne({
  $or: [
    { apiKeys: apiKey },
    { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
  ]
});

// AFTER (remove the plaintext branch)
const user = await User.findOne({
  apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } }
});
```

### Step 3: Remove apiKeys field from schema (after migration confirmed)

**File**: `apps/api/src/models/User.ts`
Remove or comment out:
```typescript
// apiKeys: [{ type: String }],  // REMOVED: migrated to apiKeyHashes
```

## Deployment Order

1. Deploy Step 2 first (keep both branches) — new code accepts both while old keys still exist
2. Run migration script: `pnpm --filter @ai-validator/api run migrate-api-keys`
3. Verify no `apiKeys` arrays have content: `db.users.find({ apiKeys: { $not: { $size: 0 } } }).count()` → should be 0
4. Deploy Step 3 (remove schema field and auth branch)

## Verification

1. After migration: MongoDB query shows all `apiKeys` arrays are empty
2. Existing API keys still work (they're now in `apiKeyHashes`)
3. New API key generation stores in `apiKeyHashes` only
4. Auth middleware no longer queries `apiKeys` field

## Definition of Done
- [ ] Migration script written and tested
- [ ] Migration run on production (all plaintext keys gone)
- [ ] Auth middleware no longer queries `apiKeys`
- [ ] `apiKeys` schema field removed
- [ ] Build passes
