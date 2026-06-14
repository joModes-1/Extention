# 02 — Database Schema & Data Model Discovery

**Project:** AI Validator  
**Database:** MongoDB (via Mongoose ODM)  
**Connection:** `mongoose.connect(config.database.mongoUri, { dbName: config.database.dbName, retryWrites: true, w: 'majority', maxPoolSize: 10 })`  
**Primary DB name:** `ai_validator` (also referenced as `villa_db` in maintenance scripts — see flags)  
**Scan date:** 2026-06-12  

---

## Collections Overview

| # | Mongoose Model | Collection Name | timestamps | Soft Delete |
|---|---------------|-----------------|------------|-------------|
| 1 | `User` | `users` | `{ timestamps: true }` | status: 'deleted' (not `deletedAt`) |
| 2 | `Validation` | `validations` | `{ timestamps: true }` | None |
| 3 | `ValidationResult` | `validationresults` | `{ timestamps: true }` | None |
| 4 | `Feedback` | `feedbacks` | `{ timestamps: true }` | None |
| 5 | `Credit` | `credits` | `{ timestamps: true }` | None |
| 6 | `DeviceFingerprint` | `devicefingerprints` | `{ createdAt: true, updatedAt: false }` | isBlocked flag only |
| 7 | `ModelProvider` | `modelproviders` | `{ timestamps: true }` | None |
| 8 | `PendingPayment` | `pendingpayments` | `{ createdAt: true, updatedAt: false }` | None |

---

## 1. Collection: `users`

**File:** `apps/api/src/models/User.ts`  
**Mongoose Model:** `User`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | Primary key |
| `name` | String | No | — | maxlength: 80, trim | Display name |
| `email` | String | Yes | — | unique, lowercase, trim | Login identifier |
| `password` | String | Yes | — | minlength: 8 | bcrypt hash (12 rounds) — excluded from toJSON |
| `role` | String (enum) | No | `'user'` | enum: UserRole | See enum values below |
| `plan` | String (enum) | No | `'free'` | enum: UserPlan | See enum values below |
| `status` | String (enum) | No | `'active'` | enum: ['active','disabled','deleted'] | Account lifecycle |
| `orgId` | String | No | — | sparse index | Multi-tenant org identifier |
| `apiKeys` | [String] | No | `[]` | — | LEGACY: plaintext keys (deprecated) |
| `apiKeyHashes[].hash` | String | Yes | — | — | bcrypt/hash of API key |
| `apiKeyHashes[].createdAt` | Date | No | `Date.now` | — | |
| `apiKeyHashes[].lastUsedAt` | Date | No | `null` | — | |
| `apiKeyHashes[].revokedAt` | Date | No | — | optional | |
| `apiKeyHashes[].expiresAt` | Date | No | — | optional | |
| `apiKeyHashes[].name` | String | No | — | optional | Human label |
| `emailVerified` | Boolean | No | `false` | — | |
| `emailVerificationCode` | String | No | `null` | — | Plaintext OTP in DB |
| `emailVerificationExpiry` | Date | No | `null` | — | |
| `registeredMachineId` | String | No | `null` | sparse index | Machine-lock |
| `preferences.privacyMode` | String (enum) | No | `'local-only'` | enum: ['local-only','third-party-allowed','enterprise'] | |
| `preferences.modelPreferences.code` | String | No | — | — | |
| `preferences.modelPreferences.text` | String | No | — | — | |
| `preferences.modelPreferences.design` | String | No | — | — | |
| `preferences.rules` | Mixed | No | — | — | |
| `preferences.styleProfile.acceptedRules` | [String] | No | — | — | |
| `preferences.styleProfile.rejectedRules` | [String] | No | — | — | |
| `preferences.styleProfile.namingConvention` | String (enum) | No | — | enum: ['camelCase','snake_case','PascalCase'] | |
| `preferences.styleProfile.tonePreference` | String | No | — | — | |
| `preferences.styleProfile.commonPatterns` | [String] | No | — | — | |
| `preferences.notifications.email` | Boolean | No | `true` | — | |
| `preferences.notifications.inApp` | Boolean | No | `true` | — | |
| `preferences.notifications.webhook` | String | No | — | — | |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Enum Values

**UserRole** (from `packages/shared/src/types/user.ts`):
- `'user'` (default)
- `'admin'`
- `'enterprise'`

**UserPlan** (from `packages/shared/src/types/user.ts`):
- `'free'` (default)
- `'pro'`
- `'team'`
- `'enterprise'`

**status**:
- `'active'` (default)
- `'disabled'`
- `'deleted'`

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| email | unique | `{ email: 1 }` | Login lookup |
| status | single | `{ status: 1 }` | Active user filtering |
| orgId | sparse | `{ orgId: 1 }` | Multi-tenant queries |
| registeredMachineId | sparse | `{ registeredMachineId: 1 }` | Machine-lock lookup |

### Methods

- `comparePassword(candidatePassword: string): Promise<boolean>` — bcrypt compare; throws if password field not loaded
- Pre-save hook: hashes password on modification (bcrypt, 12 rounds)
- `toJSON` transform: removes `password`, `_id`, `__v`; adds `id`

### State Machine: `status`

```
active --[admin disable]--> disabled
active --[account delete]--> deleted
disabled --[admin re-enable]--> active
```

No transition is enforced in schema middleware; transitions happen via direct field assignment in service code.

---

## 2. Collection: `validations`

**File:** `apps/api/src/models/Validation.ts`  
**Mongoose Model:** `Validation`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | index | Foreign key to users._id (stored as string) |
| `userPlan` | String (enum) | No | — | enum: UserPlan, index | Snapshot of plan at time of validation |
| `workspaceId` | String | No | — | — | |
| `fileName` | String | No | — | — | |
| `fileType` | String | No | — | — | No enum constraint — any string accepted |
| `language` | String | No | — | — | |
| `hash` | String | Yes | — | index | Content hash for cache lookup |
| `validatorVersion` | String | Yes | — | — | |
| `rulesHash` | String | No | — | — | Hash of active rules set |
| `mode` | String (enum) | No | `'sync'` | enum: ['sync','async'] | |
| `status` | String (enum) | No | `'queued'` | enum: ['queued','running','succeeded','failed','canceled'], index | |
| `startedAt` | Date | No | `Date.now` | index | |
| `completedAt` | Date | No | — | — | |
| `latencyMs` | Number | No | — | — | |
| `cacheHit` | Boolean | No | `false` | — | |
| `linesReviewed` | Number | No | `0` | — | |
| `expiresAt` | Date | No | — | — | TTL field; set by pre-save hook |
| `costEstimate` | Number | No | — | — | Stored as float; see P0 flag |
| `summary.issuesBySeverity.critical` | Number | No | `0` | — | |
| `summary.issuesBySeverity.major` | Number | No | `0` | — | |
| `summary.issuesBySeverity.minor` | Number | No | `0` | — | |
| `summary.issuesBySeverity.info` | Number | No | `0` | — | |
| `summary.confidenceAvg` | Number | No | — | — | |
| `summary.sources` | [String] | No | — | — | |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| userId_startedAt | compound | `{ userId: 1, startedAt: -1 }` | User history |
| hash_version_rules | compound | `{ hash: 1, validatorVersion: 1, rulesHash: 1 }` | Cache lookup |
| status_startedAt | compound | `{ status: 1, startedAt: -1 }` | Queue monitoring |
| expiresAt | TTL | `{ expiresAt: 1 }` | expireAfterSeconds: 0 |
| userId | single | `{ userId: 1 }` | (also covered by compound) |
| hash | single | `{ hash: 1 }` | (also covered by compound) |
| status | single | `{ status: 1 }` | (also covered by compound) |
| startedAt | single | `{ startedAt: 1 }` | (also covered by compound) |
| userPlan | single | `{ userPlan: 1 }` | |

### State Machine: `status`

```
queued --> running --> succeeded
                  --> failed
                  --> canceled
queued --> canceled
```

TTL behavior (pre-save hook):
- If `cacheHit = true` and `expiresAt` not set: `expiresAt = now + 7 days`
- Non-cache-hit records: `expiresAt` not set (persisted indefinitely unless set externally)
- NOTE: Non-cache records have no TTL expiry. Long-term data growth risk.

---

## 3. Collection: `validationresults`

**File:** `apps/api/src/models/ValidationResult.ts`  
**Mongoose Model:** `ValidationResult`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `validationId` | String | Yes | — | index | FK to validations._id (string) |
| `issueId` | String | Yes | crypto default | unique | `issue-{timestamp36}-{12randomBytes}` |
| `source` | String (enum) | Yes | — | enum: ValidatorSource | See enum below |
| `type` | String (enum) | Yes | — | enum: IssueType | See enum below |
| `severity` | String (enum) | Yes | — | enum: Severity, index | |
| `confidence` | Number | Yes | — | min: 0, max: 1 | Float 0–1 |
| `message` | String | Yes | — | — | |
| `ruleId` | String | No | — | — | |
| `range.startLine` | Number | Yes | — | — | |
| `range.startCol` | Number | Yes | — | — | |
| `range.endLine` | Number | Yes | — | — | |
| `range.endCol` | Number | Yes | — | — | |
| `suggestedFix.description` | String | No | — | — | |
| `suggestedFix.replacement` | String | No | — | — | |
| `suggestedFix.range.startLine` | Number | No | — | min: 0 | |
| `suggestedFix.range.startCol` | Number | No | — | min: 0 | |
| `suggestedFix.range.endLine` | Number | No | — | min: 0 | |
| `suggestedFix.range.endCol` | Number | No | — | min: 0 | |
| `docsUrl` | String | No | — | — | |
| `metadata` | Mixed | No | — | no `__proto__`/`constructor`/`prototype` keys | Prototype pollution guard |
| `tags` | [String] | No | — | — | |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Enum Values

**ValidatorSource**:
`'eslint'`, `'eslint-ready'`, `'flake8'`, `'semgrep'`, `'axe-core'`, `'gpt-4'`, `'claude-3'`, `'gemini-pro'`, `'groq-llama'`, `'groq-llama-70b'`, `'groq-llama-70b-alt'`, `'local-grammar'`, `'contrast-checker'`, `'cross-validator'`

**IssueType**:
`'bug'`, `'security'`, `'performance'`, `'style'`, `'quality'`, `'code'`, `'text'`, `'design'`

**Severity**:
`'critical'`, `'major'`, `'minor'`, `'info'`

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| issueId | unique | `{ issueId: 1 }` | Dedup |
| validationId_severity | compound | `{ validationId: 1, severity: 1 }` | Filtered result fetch |
| source_ruleId | compound | `{ source: 1, ruleId: 1 }` | Analytics |
| validationId | single | `{ validationId: 1 }` | (also in compound) |
| severity | single | `{ severity: 1 }` | (also in compound) |

### Pre-save Validation

- `range.endLine >= range.startLine`
- `range.endCol >= range.startCol` when on same line
- Same constraints for `suggestedFix.range`

---

## 4. Collection: `feedbacks`

**File:** `apps/api/src/models/Feedback.ts`  
**Mongoose Model:** `Feedback`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | index | FK to users._id |
| `validationId` | String | Yes | — | index | FK to validations._id |
| `issueId` | String | Yes | — | index | FK to validationresults.issueId |
| `accepted` | Boolean | Yes | — | — | User accepted/rejected the suggestion |
| `rating` | Number | No | — | min: 1, max: 5 | Optional star rating |
| `comment` | String | No | — | maxlength: 1000 | |
| `timestamp` | Date | No | `Date.now` | index | Redundant with createdAt |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| userId | single | `{ userId: 1 }` | |
| validationId | single | `{ validationId: 1 }` | |
| issueId | single | `{ issueId: 1 }` | |
| timestamp | single | `{ timestamp: 1 }` | |
| userId_timestamp | compound | `{ userId: 1, timestamp: -1 }` | User feedback history |
| issueId_accepted | compound | `{ issueId: 1, accepted: 1 }` | Acceptance rate analytics |

### Notes

- No uniqueness constraint on `(userId, issueId)` — a user can submit multiple feedback entries for the same issue.
- `timestamp` field duplicates `createdAt` (both track creation time); wastes storage and creates confusion.

---

## 5. Collection: `credits`

**File:** `apps/api/src/models/Credit.ts`  
**Mongoose Model:** `Credit`  
**Service:** `apps/api/src/services/CreditService.ts`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | **unique** | One credit record per user |
| `creditBalance` | Number | Yes | `100000` | — | Stored as raw token count (NOT display credits) |
| `planType` | String (enum) | No | `'free'` | enum: UserPlan | |
| `totalUsed` | Number | No | `0` | — | Cumulative tokens consumed |
| `validationsThisMonth` | Number | No | `0` | — | Monthly quota counter |
| `monthAnchor` | Date | No | `new Date()` | — | Calendar month boundary |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| userId | unique | `{ userId: 1 }` | One-to-one with users |
| planType_creditBalance | compound | `{ planType: 1, creditBalance: 1 }` | Analytics / admin queries |

### Credit Accounting Model

- **1 credit = 2000 tokens** (`CreditService.TOKENS_PER_CREDIT = 2000`)
- `creditBalance` is stored in **raw tokens** (e.g., 100,000 = 50 display credits)
- Display layer: `Math.floor(creditBalance / 2000)`
- Deduction method: `$inc: { creditBalance: -cost, totalUsed: cost }` where `cost = inputTokens + outputTokens`
- Atomic check-and-deduct: `findOneAndUpdate({ userId, creditBalance: { $gte: cost } }, { $inc: ... })`
- Month reset: checked by comparing `monthAnchor` year+month with current date; resets `validationsThisMonth` to 1 on boundary cross

### State Machine: `planType`

```
free --> pro --> enterprise
free --> team --> enterprise
(any) <-- admin setPlan override
```

Transitions driven by `CreditService.setPlan(userId, plan)`. On upgrade, `creditBalance` is set to `max(currentBalance, newPlanAllotment)`.

---

## 6. Collection: `devicefingerprints`

**File:** `apps/api/src/models/DeviceFingerprint.ts`  
**Mongoose Model:** `DeviceFingerprint`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | index | FK to users._id |
| `deviceId` | String | Yes | — | index | Pre-hashed fingerprint value |
| `ipAddress` | String | Yes | — | — | Raw IPv4/IPv6 address stored plaintext |
| `userAgent` | String | No | — | — | Raw user-agent string |
| `isBlocked` | Boolean | No | `false` | — | |
| `blockReason` | String | No | — | — | |
| `createdAt` | Date | auto | auto | — | via `timestamps: { createdAt: true, updatedAt: false }` |
| `lastSeen` | Date | — | — | — | **Defined in interface, NOT in schema** |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| userId_deviceId | unique compound | `{ userId: 1, deviceId: 1 }` | One record per device per user |
| ipAddress_createdAt | compound | `{ ipAddress: 1, createdAt: -1 }` | IP abuse detection |
| userId | single | `{ userId: 1 }` | |
| deviceId | single | `{ deviceId: 1 }` | |

---

## 7. Collection: `modelproviders`

**File:** `apps/api/src/models/ModelProvider.ts`  
**Mongoose Model:** `ModelProvider`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | index | FK to users._id |
| `provider` | String (enum) | Yes | — | enum: ['openai','anthropic','google','azure','openrouter','custom'] | |
| `name` | String | Yes | — | trim, maxlength: 80 | Human label |
| `apiKey` | String | Yes | — | trim | **PLAINTEXT API KEY IN DATABASE** |
| `defaultModel` | String | No | — | trim | |
| `baseUrl` | String | No | — | trim | |
| `createdAt` | Date | auto | auto | — | via timestamps |
| `updatedAt` | Date | auto | auto | — | via timestamps |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| userId | single | `{ userId: 1 }` | |
| userId_provider_name | compound (non-unique) | `{ userId: 1, provider: 1, name: 1 }` | Not unique — duplicates allowed |

### toJSON Transform

Removes `_id`, `__v`; adds `id`.

---

## 8. Collection: `pendingpayments`

**File:** `apps/api/src/models/PendingPayment.ts`  
**Mongoose Model:** `PendingPayment`

### Fields

| Field | Type | Required | Default | Constraints | Notes |
|-------|------|----------|---------|-------------|-------|
| `_id` | ObjectId | auto | auto | — | |
| `userId` | String | Yes | — | index | FK to users._id |
| `targetPlan` | String (enum) | Yes | — | enum: UserPlan | Plan being purchased |
| `orderTrackingId` | String | Yes | — | unique, index | PesaPal/payment provider order ID |
| `amount` | Number | Yes | — | — | **Float monetary amount** |
| `currency` | String | No | `'USD'` | — | |
| `paidAt` | Date | No | — | — | Set on payment confirmation |
| `createdAt` | Date | auto | auto | — | via `timestamps: { createdAt: true, updatedAt: false }` |

### Indexes

| Index | Type | Fields | Notes |
|-------|------|--------|-------|
| orderTrackingId | unique | `{ orderTrackingId: 1 }` | Payment dedup |
| userId | single | `{ userId: 1 }` | |
| createdAt | TTL | `{ createdAt: 1 }` | expireAfterSeconds: 86400 (24 hours) |

### State Machine: payment lifecycle

```
[created, paidAt = null] --> [confirmed, paidAt = Date] --> [auto-deleted by TTL at createdAt + 24h]
```

NOTE: Once `paidAt` is set, the document still auto-expires after 24h from `createdAt`. If a payment arrives >24h after order creation, the PendingPayment document will have been deleted and the webhook/callback cannot find it to confirm the upgrade.

---

## Maintenance Scripts (no migration framework)

There is **no migration framework** (no mongomigrate, no mongoose-migrate, no custom versioned scripts). All schema changes are applied ad-hoc.

Scripts found in `apps/api/src/scripts/`:

| Script | Purpose | Notable Issues |
|--------|---------|----------------|
| `create-admin.ts` | Creates/promotes admin user | Hardcoded `admin@example.com` / `AdminPass123!` credentials in source |
| `reset-credits.ts` | Resets a specific user's credits | Hardcoded email `jomodes777@gmail.com` in source |
| `upgrade-plan.ts` | Upgrades user plan via PendingPayment lookup | Tries two DB names (`ai_validator`, `villa_db`) — indicates DB name inconsistency |

---

## BillingService: In-Memory Only (Critical Architecture Gap)

`apps/api/src/services/billingService.ts` — The `BillingService` class manages subscriptions and usage entirely in **process memory** (`Map<string, Subscription>`, `Map<string, Usage>`). This data is **not persisted to MongoDB**. On any process restart, all subscription and usage tracking is lost. This service runs in parallel with `CreditService` (which does persist to MongoDB), creating a split-brain billing architecture.

---

## Flags & Findings

### [P0] — Float Used for Monetary `amount` in PendingPayment
**File:** `apps/api/src/models/PendingPayment.ts:19`  
**Category:** DataIntegrity  
**Finding:** `amount` field uses `Number` (IEEE 754 float64). Payment amounts (PesaPal charges) stored as floats are subject to rounding errors (e.g., `29.99 * 3` = `89.97000000000001`).  
**Impact:** Incorrect payment amounts recorded; potential billing disputes; audit trail corrupted.  
**Fix:** Change `amount` to `Schema.Types.Decimal128` and store in lowest currency unit (e.g., cents/fils as integer). Convert at application boundary.

---

### [P0] — Plaintext Third-Party API Keys in `modelproviders` Collection
**File:** `apps/api/src/models/ModelProvider.ts:34`  
**Category:** Security  
**Finding:** `apiKey` field stores OpenAI, Anthropic, Google, Azure, and OpenRouter API keys as plaintext strings in MongoDB. Any MongoDB read access (misconfigured Atlas, compromised backup, developer with DB access) exposes all user API keys.  
**Impact:** Full compromise of all users' third-party API credentials. Attacker can run up arbitrary costs against users' accounts at OpenAI/Anthropic/etc.  
**Fix:** Encrypt at the application layer before write (AES-256-GCM with a KMS-managed key). Store only the ciphertext in the field. Decrypt at read time in the service layer. Never log the decrypted value.

---

### [P0] — Plaintext Email Verification Code Stored in `users` Collection
**File:** `apps/api/src/models/User.ts:82`  
**Category:** Security  
**Finding:** `emailVerificationCode` is stored as plaintext. If the `users` collection is exfiltrated, an attacker can verify any account by using the leaked OTP directly.  
**Impact:** Account takeover via OTP replay without email access.  
**Fix:** Hash the verification code (SHA-256 is sufficient for short-lived OTPs) before storing. Compare the hash of the submitted code against the stored hash.

---

### [P0] — Legacy `apiKeys` Array Stores Plaintext API Keys
**File:** `apps/api/src/models/User.ts:68–70`  
**Category:** Security  
**Finding:** The deprecated `apiKeys: [{ type: String }]` field stores raw plaintext API key strings. The comment says migration is in progress but no migration script exists. Existing documents in production still carry plaintext keys.  
**Impact:** Any MongoDB read exposes API keys that grant authenticated API access.  
**Fix:** Run a one-time migration to delete all values in `apiKeys` arrays across all user documents. Then remove the field from the schema in the same deploy.

---

### [P1] — No Unique Constraint on `(userId, provider, name)` in `modelproviders`
**File:** `apps/api/src/models/ModelProvider.ts:53`  
**Category:** DataIntegrity  
**Finding:** The compound index `{ userId: 1, provider: 1, name: 1 }` is explicitly declared `{ unique: false }`. A user can create duplicate provider configurations with the same name and provider, leading to ambiguous key resolution.  
**Impact:** Application code that does `findOne({ userId, provider })` may return the wrong key; silent credential confusion.  
**Fix:** Change to `{ unique: true }` or add application-layer dedup validation before insert.

---

### [P1] — `lastSeen` Field on DeviceFingerprint Defined in Interface but Missing from Schema
**File:** `apps/api/src/models/DeviceFingerprint.ts:9`  
**Category:** DataIntegrity  
**Finding:** `IDeviceFingerprint` interface declares `lastSeen: Date`, but the Mongoose schema has no `lastSeen` field. Any write to `doc.lastSeen = new Date()` is silently discarded by Mongoose (no strict-mode error because the interface mismatch bypasses type checking at runtime).  
**Impact:** Device "last seen" tracking never persists. Security features relying on activity recency are broken.  
**Fix:** Add `lastSeen: { type: Date, default: Date.now }` to `DeviceFingerprintSchema` and update the compound index or add a standalone index `{ userId: 1, lastSeen: -1 }`.

---

### [P1] — No Soft Delete on Business Records (`validations`, `feedbacks`, `modelproviders`)
**File:** `apps/api/src/models/Validation.ts`, `Feedback.ts`, `ModelProvider.ts`  
**Category:** DataIntegrity  
**Finding:** None of the core business collections (`validations`, `validationresults`, `feedbacks`, `modelproviders`) have a `deletedAt` field or any soft-delete mechanism. Hard deletes permanently destroy audit trails.  
**Impact:** Regulatory compliance risk (GDPR right-to-be-forgotten must be explicit, not accidental); loss of validation history for debugging; no recoverability from accidental deletion.  
**Fix:** Add `deletedAt: { type: Date, default: null }` to these schemas. Filter active records with `{ deletedAt: null }` in queries. Add index `{ deletedAt: 1 }` for performance.

---

### [P1] — PendingPayment TTL May Delete Records Before Payment Webhook Arrives
**File:** `apps/api/src/models/PendingPayment.ts:29`  
**Category:** Logic  
**Finding:** `expireAfterSeconds: 86400` (24 hours) on `createdAt`. PesaPal IPN (Instant Payment Notification) delivery is not guaranteed to arrive within 24 hours if the payment provider has delays, retries, or the webhook endpoint is temporarily down.  
**Impact:** Payment confirmed by PesaPal but PendingPayment document already deleted. User pays but account is never upgraded.  
**Fix:** Extend TTL to at least 72 hours (259200 seconds), or implement a payment reconciliation job that polls PesaPal's order status API for orders older than 20 hours that remain `paidAt = null`.

---

### [P1] — `fileType` in `validations` Has No Enum Constraint
**File:** `apps/api/src/models/Validation.ts:49`  
**Category:** DataIntegrity  
**Finding:** `fileType: String` with no enum validation. The shared schema (`ValidationRequestSchema`) uses `z.enum(['code', 'text', 'design'])` for request validation, but the model accepts any string, so any bypass of the Zod layer persists arbitrary values.  
**Impact:** Data inconsistency; analytics queries broken; future enum addition silently breaks existing filtering.  
**Fix:** Add `enum: ['code', 'text', 'design']` to the `fileType` field in the Mongoose schema.

---

### [P1] — `userId` Foreign Keys Stored as String, Not ObjectId
**File:** All models (User.ts, Validation.ts, Credit.ts, DeviceFingerprint.ts, ModelProvider.ts, PendingPayment.ts, Feedback.ts)  
**Category:** DataIntegrity  
**Finding:** All cross-collection references use `type: String` rather than `type: Schema.Types.ObjectId, ref: 'User'`. This prevents Mongoose `populate()`, disables referential integrity checks, and makes it easy to store malformed IDs.  
**Impact:** No ORM-level join capability; any typo or type coercion produces a dangling reference with no error; difficult to query across collections using Mongoose's built-in tools.  
**Fix:** Change FK fields to `{ type: Schema.Types.ObjectId, ref: 'ModelName' }` and update all service code that calls `.findById(userId)` or `.find({ userId })` to pass `mongoose.Types.ObjectId(userId)` rather than a raw string.

---

### [P1] — No Migration Framework; Two Database Names in Use
**File:** `apps/api/src/scripts/upgrade-plan.ts:49`  
**Category:** Architecture  
**Finding:** The upgrade-plan script searches both `ai_validator` and `villa_db` database names, indicating that at least some production data may reside in `villa_db`. The main application connects to `ai_validator`. There is no migration framework managing schema versions.  
**Impact:** Ambiguous production data location; schema changes applied manually are not tracked; rollback is impossible.  
**Fix:** Adopt a migration framework (e.g., `migrate-mongo`). Audit and consolidate all data into one database name. Remove `villa_db` references from scripts.

---

### [P1] — BillingService Subscriptions and Usage Stored In-Memory Only
**File:** `apps/api/src/services/billingService.ts`  
**Category:** Architecture  
**Finding:** `BillingService` uses `Map<string, Subscription>` and `Map<string, Usage>` — no MongoDB persistence. All subscription state is lost on process restart. This runs concurrently with `CreditService` which does persist.  
**Impact:** Billing data lost on every deploy or crash; `getUsageStats()` always returns null after restart; `checkLimits()` always returns "within limits" after restart; `getUserSubscription()` always returns a default free plan after restart.  
**Fix:** Create a `Subscription` Mongoose model and persist subscription state. Merge or clearly separate responsibility from `CreditService`.

---

### [P1] — Hardcoded Credentials and Personal Email in Maintenance Scripts
**File:** `apps/api/src/scripts/create-admin.ts:20–22`, `apps/api/src/scripts/reset-credits.ts:11`  
**Category:** Security  
**Finding:** `create-admin.ts` hardcodes `admin@example.com` / `AdminPass123!`. `reset-credits.ts` hardcodes a personal email address (`jomodes777@gmail.com`) and a production order tracking UUID in source code.  
**Impact:** Default admin credentials checked into git will be exploited. Personal data (email, payment tracking ID) in version-controlled code violates data minimization principles.  
**Fix:** Remove all hardcoded values. Accept credentials/targets via CLI arguments or environment variables. Rotate any credentials or API keys if these scripts have been pushed to any remote.

---

### [P2] — `timestamp` Field in `feedbacks` Duplicates `createdAt`
**File:** `apps/api/src/models/Feedback.ts:44`  
**Category:** DataIntegrity  
**Finding:** Both `timestamp: { type: Date, default: Date.now }` and `createdAt` (from `timestamps: true`) track the creation time of a feedback record. Two fields with the same semantic meaning can diverge if one is manually updated.  
**Impact:** Analytics queries that use `timestamp` may differ from those using `createdAt`; extra storage; developer confusion.  
**Fix:** Remove the manual `timestamp` field and update all queries/indexes to use `createdAt`.

---

### [P2] — Non-Cache Validation Records Have No TTL Expiry
**File:** `apps/api/src/models/Validation.ts:119–122`  
**Category:** Architecture  
**Finding:** The pre-save hook only sets `expiresAt` for documents where `cacheHit = true`. All other validation records (the majority) have no `expiresAt` and will accumulate indefinitely. `ValidationResult` records have no TTL at all.  
**Impact:** Unbounded collection growth; MongoDB storage costs scale linearly with validations over time; no retention policy enforced.  
**Fix:** Define a retention policy (e.g., 90 days for validation records, 30 days for results). Set `expiresAt` for all documents in the pre-save hook based on the policy. Alternatively, create a scheduled cleanup job.

---

### [P2] — `costEstimate` in Validation Stored as Float Number
**File:** `apps/api/src/models/Validation.ts:88`  
**Category:** DataIntegrity  
**Finding:** `costEstimate: Number` used to record estimated token/credit cost. `Number` in JavaScript/BSON is IEEE 754 float64. For fractional token costs, rounding errors accumulate in aggregation queries.  
**Impact:** Aggregate cost reports will have rounding error; misleading billing estimates.  
**Fix:** Store as integer (tokens, not credits) to eliminate fractional representation, or use `Decimal128` for currency-equivalent precision.

---

## Relationship Map

```
users (1)
  |--< validations (userId: String --> users._id)
  |--< credits (userId: String, unique --> users._id)  [1:1]
  |--< devicefingerprints (userId: String --> users._id)
  |--< modelproviders (userId: String --> users._id)
  |--< feedbacks (userId: String --> users._id)
  |--< pendingpayments (userId: String --> users._id)

validations (1)
  |--< validationresults (validationId: String --> validations._id)
  |--< feedbacks (validationId: String --> validations._id)

validationresults (1)
  |--< feedbacks (issueId: String --> validationresults.issueId)
```

All relationships use **String** foreign keys (not ObjectId refs). No Mongoose `populate()` is used; all joins are manual `findOne/find` calls.

---

## Index Consolidation Opportunities

Several models define individual single-field indexes that are already covered by compound indexes on the same leading key:

| Collection | Redundant Single Index | Covered By |
|------------|----------------------|------------|
| validations | `{ userId: 1 }` | `{ userId: 1, startedAt: -1 }` |
| validations | `{ hash: 1 }` | `{ hash: 1, validatorVersion: 1, rulesHash: 1 }` |
| validations | `{ status: 1 }` | `{ status: 1, startedAt: -1 }` |
| validationresults | `{ validationId: 1 }` | `{ validationId: 1, severity: 1 }` |
| validationresults | `{ severity: 1 }` | `{ validationId: 1, severity: 1 }` |
| feedbacks | `{ userId: 1 }` | `{ userId: 1, timestamp: -1 }` |
| feedbacks | `{ issueId: 1 }` | `{ issueId: 1, accepted: 1 }` |

Removing these reduces write overhead and index storage without losing query coverage.
