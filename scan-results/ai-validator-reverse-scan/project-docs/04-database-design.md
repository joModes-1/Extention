# Database Design — Villa Code (AI Validator)

> Evidence source: discovery phase 02. Scan date 2026-06-12.
> Database: MongoDB Atlas via Mongoose 8.0.3. Connection pool: maxPoolSize 10.

---

## 1. Connection & Configuration

```
URI: MONGODB_URI env var (required in production)
DB name: ai_validator (config.database.dbName, env DB_NAME)
WARNING: Scripts reference a second DB name "villa_db" (upgrade-plan.ts) — data may exist in both.
Connection options: { retryWrites: true, w: 'majority', maxPoolSize: 10 }
```

No migration framework. Schema changes are applied ad-hoc directly to production. Rollback is impossible.

---

## 2. Collections

### 2.1 `users`

**Model file**: `apps/api/src/models/User.ts`

| Field | Type | Required | Default | Constraints | Status |
|-------|------|----------|---------|-------------|--------|
| `_id` | ObjectId | auto | auto | — | IMPLEMENTED |
| `name` | String | No | — | maxlength:80, trim | IMPLEMENTED |
| `email` | String | Yes | — | unique, lowercase, trim | IMPLEMENTED |
| `password` | String | Yes | — | minlength:8, bcrypt hash (12 rounds) | IMPLEMENTED |
| `role` | String enum | No | `'user'` | `['user','admin','enterprise']` | IMPLEMENTED |
| `plan` | String enum | No | `'free'` | `['free','pro','team','enterprise']` | IMPLEMENTED |
| `status` | String enum | No | `'active'` | `['active','disabled','deleted']` | IMPLEMENTED |
| `orgId` | String | No | — | sparse index | IMPLEMENTED |
| `apiKeys` | [String] | No | `[]` | LEGACY — plaintext keys | P0 SECURITY FLAW |
| `apiKeyHashes[].hash` | String | Yes | — | HMAC-SHA256 | IMPLEMENTED |
| `apiKeyHashes[].createdAt` | Date | No | `Date.now` | — | IMPLEMENTED |
| `apiKeyHashes[].lastUsedAt` | Date | No | null | — | IMPLEMENTED |
| `apiKeyHashes[].revokedAt` | Date | No | — | optional | IMPLEMENTED |
| `apiKeyHashes[].expiresAt` | Date | No | — | optional | IMPLEMENTED |
| `apiKeyHashes[].name` | String | No | — | human label | IMPLEMENTED |
| `emailVerified` | Boolean | No | false | — | IMPLEMENTED |
| `emailVerificationCode` | String | No | null | **PLAINTEXT OTP** | P0 SECURITY FLAW |
| `emailVerificationExpiry` | Date | No | null | 15-minute TTL | IMPLEMENTED |
| `registeredMachineId` | String | No | null | sparse index, SHA-256 of VSCode machineId | IMPLEMENTED |
| `preferences.privacyMode` | String enum | No | `'local-only'` | `['local-only','third-party-allowed','enterprise']` | BROKEN (overridden in orchestrator) |
| `preferences.modelPreferences` | Object | No | — | code/text/design keys | IMPLEMENTED |
| `preferences.styleProfile` | Object | No | — | naming convention, tone, patterns | IMPLEMENTED |
| `preferences.notifications` | Object | No | `{email:true,inApp:true}` | webhook URL optional | IMPLEMENTED |
| `createdAt`, `updatedAt` | Date | auto | auto | via `timestamps:true` | IMPLEMENTED |

**Indexes**: `{ email: 1 }` unique, `{ status: 1 }`, `{ orgId: 1 }` sparse, `{ registeredMachineId: 1 }` sparse

**Methods**: `comparePassword(candidate)` → bcrypt compare; pre-save hook hashes password; `toJSON` removes `password`, `_id`, `__v`

**Status state machine**:
```
active → disabled (admin action)
active → deleted (admin delete)
disabled → active (admin re-enable)
```
No transition guard enforced at schema level — direct field assignment only.

---

### 2.2 `validations`

**Model file**: `apps/api/src/models/Validation.ts`

| Field | Type | Required | Default | Notes |
|-------|------|----------|---------|-------|
| `userId` | String | Yes | — | FK to users._id (String, not ObjectId ref) |
| `userPlan` | String enum | No | — | Snapshot at time of validation |
| `hash` | String | Yes | — | Content hash for cache key |
| `validatorVersion` | String | Yes | — | |
| `rulesHash` | String | No | — | |
| `mode` | String enum | No | `'sync'` | `['sync','async']` |
| `status` | String enum | No | `'queued'` | `['queued','running','succeeded','failed','canceled']` |
| `startedAt` | Date | No | `Date.now` | |
| `completedAt` | Date | No | — | |
| `latencyMs` | Number | No | — | |
| `cacheHit` | Boolean | No | false | |
| `expiresAt` | Date | No | — | TTL field — only set for cache-hit records (7 days). Non-cache records accumulate indefinitely. |
| `costEstimate` | Number | No | — | **Float** — P2 data integrity issue |
| `summary.*` | Object | No | — | issuesBySeverity counts, confidenceAvg, sources |
| `fileType` | String | No | — | **No enum constraint** — any string accepted (P1 flaw) |
| `fileName`, `language`, `workspaceId` | String | No | — | |

**Indexes**: compound `{userId,startedAt}`, compound `{hash,validatorVersion,rulesHash}`, compound `{status,startedAt}`, TTL `{expiresAt}`

**Status state machine**:
```
queued → running → succeeded
                 → failed
                 → canceled
queued → canceled
```

**P1 flaw**: Non-cache records (majority) have no `expiresAt` — unlimited growth over time.

---

### 2.3 `validationresults`

**Model file**: `apps/api/src/models/ValidationResult.ts`

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `validationId` | String | Yes | FK to validations._id |
| `issueId` | String | Yes | unique — `issue-{timestamp36}-{12randomBytes}` |
| `source` | String enum | Yes | `['eslint','gpt-4','claude-3','gemini-pro','groq-llama',...]` |
| `type` | String enum | Yes | `['bug','security','performance','style','quality','code','text','design']` |
| `severity` | String enum | Yes | `['critical','major','minor','info']` |
| `confidence` | Number | Yes | min:0, max:1 |
| `message` | String | Yes | — |
| `range` | Object | Yes | startLine, startCol, endLine, endCol |
| `suggestedFix` | Object | No | description, replacement, range |
| `metadata` | Mixed | No | Prototype pollution guard (blocks `__proto__`, `constructor`, `prototype` keys) |

**Indexes**: `{issueId}` unique, compound `{validationId,severity}`, compound `{source,ruleId}`

**No TTL** — records accumulate indefinitely alongside their parent validation records.

---

### 2.4 `credits`

**Model file**: `apps/api/src/models/Credit.ts`

**One record per user** (`userId` is unique).

| Field | Type | Default | Notes |
|-------|------|---------|-------|
| `userId` | String | — | unique FK to users._id |
| `creditBalance` | Number | 100,000 | **Raw token count** (NOT display credits). Display = `Math.floor(balance / 2000)` |
| `planType` | String enum | `'free'` | |
| `totalUsed` | Number | 0 | Cumulative tokens consumed. Reset to 0 on plan change — audit trail destroyed. |
| `validationsThisMonth` | Number | 0 | Monthly quota counter |
| `monthAnchor` | Date | `new Date()` | Calendar month boundary for reset |

**Credit accounting**: 1 display credit = 2000 tokens. `creditBalance` field holds raw tokens. Deduction is atomic: `findOneAndUpdate({ creditBalance: { $gte: cost } }, { $inc: { creditBalance: -cost } })`.

**P0 flaw**: `deductActual()` has no floor guard — can drive balance below zero.

---

### 2.5 `feedbacks`

**Model file**: `apps/api/src/models/Feedback.ts`

| Field | Type | Notes |
|-------|------|-------|
| `userId` | String | FK to users._id |
| `validationId` | String | FK to validations._id |
| `issueId` | String | FK to validationresults.issueId |
| `accepted` | Boolean | User accepted/rejected suggestion |
| `rating` | Number | min:1, max:5, optional |
| `comment` | String | maxlength:1000 |
| `timestamp` | Date | **Duplicates `createdAt`** — P2 redundancy |

No unique constraint on `(userId, issueId)` — duplicate feedback allowed.

---

### 2.6 `devicefingerprints`

**Model file**: `apps/api/src/models/DeviceFingerprint.ts`

| Field | Type | Notes |
|-------|------|-------|
| `userId` | String | FK to users._id |
| `deviceId` | String | SHA-256(`userId:ip:userAgent:extensionId`).substring(0,32) |
| `ipAddress` | String | **Raw IP stored plaintext** |
| `userAgent` | String | Raw user-agent |
| `isBlocked` | Boolean | |
| `blockReason` | String | |
| `lastSeen` | — | **Defined in interface but MISSING from schema** — never persists (P1 flaw) |

**Unique index**: compound `{userId, deviceId}`. TTL: none.

---

### 2.7 `modelproviders`

**Model file**: `apps/api/src/models/ModelProvider.ts`

| Field | Type | Notes |
|-------|------|-------|
| `userId` | String | FK to users._id |
| `provider` | String enum | `['openai','anthropic','google','azure','openrouter','custom']` |
| `name` | String | maxlength:80 |
| `apiKey` | String | **PLAINTEXT — P0 security vulnerability** |
| `defaultModel` | String | |
| `baseUrl` | String | |

Compound index `{userId, provider, name}` is **non-unique** — duplicate provider configs allowed (P1 flaw).

---

### 2.8 `pendingpayments`

**Model file**: `apps/api/src/models/PendingPayment.ts`

| Field | Type | Notes |
|-------|------|-------|
| `userId` | String | FK to users._id |
| `targetPlan` | String enum | Plan being purchased |
| `orderTrackingId` | String | unique — PesaPal order ID |
| `amount` | Number | **Float monetary amount — P0 precision flaw** |
| `currency` | String | Default `'USD'` |
| `paidAt` | Date | Set on payment confirmation |

**TTL**: 24 hours from `createdAt`. **P1 flaw**: Payment webhook arriving >24h after order creation finds no document — user pays but account never upgrades.

---

## 3. Relationship Map

```
users (1)
  ├──< validations        (userId String → users._id)
  ├──< credits            (userId String, unique → users._id)  [1:1]
  ├──< devicefingerprints (userId String → users._id)
  ├──< modelproviders     (userId String → users._id)
  ├──< feedbacks          (userId String → users._id)
  └──< pendingpayments    (userId String → users._id)

validations (1)
  ├──< validationresults  (validationId String → validations._id)
  └──< feedbacks          (validationId String → validations._id)

validationresults (1)
  └──< feedbacks          (issueId String → validationresults.issueId)
```

**All FKs are stored as `String`, not `ObjectId` refs.** No Mongoose `populate()`. All joins are manual `findOne`/`find` calls.

---

## 4. Known Data Integrity Issues

| Severity | Issue | File | Fix |
|---------|-------|------|-----|
| P0 | `PendingPayment.amount` is float | `models/PendingPayment.ts:19` | Change to `Decimal128`; store in cents |
| P0 | `ModelProvider.apiKey` plaintext | `models/ModelProvider.ts:34` | AES-256-GCM encryption at rest |
| P0 | `User.emailVerificationCode` plaintext OTP | `models/User.ts:82` | SHA-256 hash before storing |
| P0 | `User.apiKeys` legacy plaintext array | `models/User.ts:68` | Migrate to hashed; drop field |
| P1 | `deductActual()` no balance floor | `services/CreditService.ts` | Add `$max: { creditBalance: 0 }` guard |
| P1 | `DeviceFingerprint.lastSeen` missing from schema | `models/DeviceFingerprint.ts` | Add field to schema |
| P1 | `PendingPayment` TTL 24h may delete before IPN arrives | `models/PendingPayment.ts:29` | Extend TTL to 72h; add reconciliation job |
| P1 | `BillingService` in-memory only | `services/billingService.ts` | Create Mongoose `Subscription` model |
| P1 | No migration framework | Multiple scripts | Adopt migrate-mongo or similar |
| P1 | Two DB names: `ai_validator` and `villa_db` | `scripts/upgrade-plan.ts:49` | Audit and consolidate |
| P1 | `Validation.fileType` has no enum constraint | `models/Validation.ts:49` | Add `enum: ['code','text','design']` |
| P1 | All FK fields are String not ObjectId | All models | Migration to ObjectId refs |
| P2 | Non-cache validation records have no TTL | `models/Validation.ts:119` | Set expiry policy for all records |
| P2 | `Feedback.timestamp` duplicates `createdAt` | `models/Feedback.ts:44` | Remove `timestamp` field |
| P2 | `Validation.costEstimate` is float | `models/Validation.ts:88` | Store as integer tokens |
