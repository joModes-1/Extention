# TASK-013 — Encrypt ModelProvider.apiKey at Rest

**Severity**: P0  
**Category**: DataIntegrity / Security  
**Effort**: L (3-5 days including migration)  
**Depends on**: Nothing  

---

## Context

`apps/api/src/models/ModelProvider.ts:34` stores user-supplied OpenAI, Anthropic, Google, Azure, and OpenRouter API keys as **plaintext strings** in MongoDB. The `GET /api/v1/model-providers` endpoint returns these keys in plaintext to the browser. Any MongoDB breach, compromised Atlas backup, or misconfigured read access exposes all users' third-party AI credentials.

## Files to Change

1. `apps/api/src/models/ModelProvider.ts` — schema
2. `apps/api/src/routes/modelProviders.ts` — encrypt on write, decrypt on read for use, mask on GET
3. New utility: `apps/api/src/utils/encryption.ts`
4. Migration script: `apps/api/src/scripts/encrypt-model-provider-keys.ts`

---

## Step-by-Step Implementation

### Step 1: Create encryption utility

Create `apps/api/src/utils/encryption.ts`:

```typescript
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_ENV = 'ENCRYPTION_KEY'; // Must be 32-byte hex string

function getKey(): Buffer {
  const hex = process.env[KEY_ENV];
  if (!hex) throw new Error(`${KEY_ENV} environment variable is required`);
  const key = Buffer.from(hex, 'hex');
  if (key.length !== 32) throw new Error(`${KEY_ENV} must be 32 bytes (64 hex chars)`);
  return key;
}

export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Format: iv(24hex) + tag(32hex) + encrypted(hex)
  return iv.toString('hex') + tag.toString('hex') + encrypted.toString('hex');
}

export function decrypt(ciphertext: string): string {
  const key = getKey();
  const iv = Buffer.from(ciphertext.slice(0, 24), 'hex');
  const tag = Buffer.from(ciphertext.slice(24, 56), 'hex');
  const data = Buffer.from(ciphertext.slice(56), 'hex');
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(data) + decipher.final('utf8');
}

export function maskKey(key: string): string {
  // Return "...XXXX" where XXXX is last 4 chars
  return key.length > 4 ? `...${key.slice(-4)}` : '****';
}
```

### Step 2: Add `ENCRYPTION_KEY` to config and env

In `apps/api/src/config/index.ts`, add:
```typescript
encryptionKey: (() => {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error('ENCRYPTION_KEY is required');
  if (Buffer.from(key, 'hex').length !== 32) throw new Error('ENCRYPTION_KEY must be 64 hex chars');
  return key;
})()
```

Add to `apps/api/.env.example`:
```
# Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
ENCRYPTION_KEY=your-64-char-hex-string-here
```

### Step 3: Update modelProviders routes

In `apps/api/src/routes/modelProviders.ts`:

**POST (create)**:
```typescript
import { encrypt, maskKey } from '../utils/encryption';
// Before saving:
const encryptedKey = encrypt(req.body.apiKey);
// Store encryptedKey, not apiKey
```

**GET (list/detail)**:
```typescript
import { decrypt, maskKey } from '../utils/encryption';
// Never return plaintext; return masked:
const providers = await ModelProvider.find({ userId });
return providers.map(p => ({ ...p.toObject(), apiKey: maskKey(decrypt(p.apiKey)) }));
// For use in AI calls: decrypt(provider.apiKey) — but never return to client
```

**PATCH (update)**:
```typescript
if (req.body.apiKey) {
  updateData.apiKey = encrypt(req.body.apiKey);
}
```

### Step 4: Write migration script

Create `apps/api/src/scripts/encrypt-model-provider-keys.ts`:

```typescript
// Reads all ModelProvider docs, decrypts any already encrypted (skips),
// encrypts plaintext keys, saves back.
// Run ONCE: pnpm --filter @ai-validator/api run encrypt-keys
import { encrypt } from '../utils/encryption';
import { ModelProvider } from '../models/ModelProvider';
import { connectDatabase } from '../config/database';

async function run() {
  await connectDatabase();
  const providers = await ModelProvider.find({});
  let migrated = 0;
  for (const p of providers) {
    // Detect if already encrypted (encrypted values start with 24 hex IV chars)
    if (/^[0-9a-f]{56}/i.test(p.apiKey)) {
      continue; // already encrypted
    }
    p.apiKey = encrypt(p.apiKey);
    await p.save();
    migrated++;
  }
  console.log(`Migrated ${migrated} of ${providers.length} provider keys`);
  process.exit(0);
}
run().catch(console.error);
```

Add to `apps/api/package.json` scripts:
```json
"encrypt-keys": "ts-node src/scripts/encrypt-model-provider-keys.ts"
```

---

## Deployment Order

1. Deploy code changes (encrypt/decrypt in routes) — keys written from this point are encrypted
2. Run migration script on production: `pnpm --filter @ai-validator/api run encrypt-keys`
3. Verify random sample of providers can be used for AI calls

---

## Verification Steps

1. Create a new model provider → key stored as ciphertext in MongoDB (verify in Atlas)
2. `GET /api/v1/model-providers` returns `"apiKey": "...XXXX"` masked format
3. Test AI call using a provider whose key is encrypted → succeeds
4. Run migration → all existing plaintext keys encrypted
5. After migration, direct MongoDB query shows no plaintext API key patterns (`sk-`, `gsk_`, etc.)

---

## Definition of Done

- [ ] `ENCRYPTION_KEY` added to config with startup validation
- [ ] All new provider keys encrypted at write
- [ ] GET endpoint returns only masked keys
- [ ] Migration script written and tested
- [ ] Migration run on production
- [ ] AI calls using encrypted keys work correctly
- [ ] Build passes
