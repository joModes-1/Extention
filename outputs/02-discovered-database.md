# Discovered Database Schema — AI Validator

> **Filled by**: Phase 2 of the reverse scan
> **Source**: Mongoose schema definitions in apps/api/src/models/
> **Purpose**: Complete data model discovered from code

---

## Database Configuration

| Setting | Value |
|---|---|
| Database type | MongoDB |
| ORM | Mongoose (no raw SQL queries) |
| Schema file | apps/api/src/models/*.ts (7 model files) |
| Migration count | 0 — Mongoose schema-based, no formal migrations |
| Seeding | NO — no seed file found |

---

## Design Principles Found in Code

| Principle | Implemented | Notes |
|---|---|---|
| UUID primary keys | NO — uses MongoDB `_id` (ObjectId by default) | No custom ID generation |
| Soft delete (deletedAt) | PARTIAL | User model has `status: 'active' | 'disabled' | 'deleted'`, but other models hard-delete |
| Timestamps (createdAt/updatedAt) | YES | All models use `timestamps: true` except PendingPayment (created only) |
| Decimal for money | N/A | Credit balance stored as Number (integers only) |
| FK indexes | PARTIAL | Some FKs indexed, some are not |
| Enum for status fields | YES — via Mongoose `enum` in schema | User.status, Validation.status use Enum strings |

---

## Tables / Models

### User

**Purpose**: User accounts with auth, preferences, device binding
**Owned by**: Platform-level
**Soft delete**: PARTIAL — has `status` field but hard-deletes via admin panel (User.findByIdAndDelete)

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| name | String | YES | maxlength: 80 | |
| email | String | NO | unique, lowercase, trim | |
| password | String | NO | minlength: 8 | Bcrypt hashed (12 rounds) |
| role | String | NO | Enum: USER, ADMIN, SUPER_ADMIN (from shared types) | Default: USER |
| plan | String | NO | Enum: FREE, PRO, TEAM, ENTERPRISE | Default: FREE |
| status | String | NO | Enum: active, disabled, deleted | Default: active |
| orgId | String | YES | sparse: true | Organizational grouping |
| apiKeys | [String] | YES | Legacy — deprecated | Being migrated to apiKeyHashes |
| apiKeyHashes | [ApiKeyHash] | YES | Sub-document array | Hash, createdAt, lastUsedAt, revokedAt, expiresAt, name |
| emailVerified | Boolean | NO | | default: false |
| emailVerificationCode | String | YES | | Stored plaintext ⚠️ |
| emailVerificationExpiry | Date | YES | | |
| registeredMachineId | String | YES | sparse: true | SHA-256 hashed device ID |
| preferences | Mixed | YES | | privacyMode, modelPreferences, rules, styleProfile, notifications |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `email` — unique (implicit from schema)
- `status` — for account filtering
- `orgId` — for multi-tenant queries
- `registeredMachineId` — for device lookup

### Validation

**Purpose**: Record of every validation job (sync or async) processed
**Owned by**: User-scoped
**Soft delete**: NO — TTL-based expiration via expiresAt field

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | indexed | |
| userPlan | String | YES | Enum: FREE, PRO, TEAM, ENTERPRISE | |
| workspaceId | String | YES | | |
| fileName | String | YES | | |
| fileType | String | YES | | |
| language | String | YES | | |
| hash | String | NO | indexed | Content hash |
| validatorVersion | String | NO | | |
| rulesHash | String | YES | | |
| mode | String | NO | Enum: sync, async | default: sync |
| status | String | NO | Enum: queued, running, succeeded, failed, canceled | indexed |
| startedAt | Date | NO | | indexed |
| completedAt | Date | YES | | |
| latencyMs | Number | YES | | |
| cacheHit | Boolean | NO | | default: false |
| linesReviewed | Number | YES | | default: 0 |
| expiresAt | Date | YES | TTL index | Auto-expire via MongoDB TTL |
| costEstimate | Number | YES | | |
| summary.issuesBySeverity | Object | NO | critical, major, minor, info counts | |
| summary.confidenceAvg | Number | YES | | |
| summary.sources | [String] | YES | | AI models used |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `{ userId: 1, startedAt: -1 }` — user validation history
- `{ hash: 1, validatorVersion: 1, rulesHash: 1 }` — cache dedup
- `{ status: 1, startedAt: -1 }` — queue management
- `{ expiresAt: 1 }` — TTL index (expireAfterSeconds: 0)

### ValidationResult

**Purpose**: Individual issues found during validation
**Owned by**: Validation-scoped (via validationId FK)
**Soft delete**: NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| validationId | String | NO | indexed | FK to Validation |
| issueId | String | NO | unique | Crypto-generated ID |
| source | String | NO | Enum: ValidatorSource values | |
| type | String | NO | Enum: IssueType values | |
| severity | String | NO | Enum: Severity values | indexed |
| confidence | Number | NO | min: 0, max: 1 | |
| message | String | NO | | |
| ruleId | String | YES | | |
| range.startLine|startCol|endLine|endCol | Number range | NO | start <= end validation |
| suggestedFix | Object | YES | description, replacement, range | |
| docsUrl | String | YES | | |
| metadata | Mixed | YES | Prototype pollution guard | |
| tags | [String] | YES | | |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `{ validationId: 1, severity: 1 }` — fetch issues by validation + severity filter
- `{ source: 1, ruleId: 1 }` — analysis queries

### Credit

**Purpose**: Per-user token credit balance and plan tracking
**Owned by**: User-scoped (1:1 with User)
**Soft delete**: NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | unique | FK to User |
| creditBalance | Number | NO | default: 100000 | Raw tokens, not display credits |
| planType | String | NO | Enum: FREE, PRO, TEAM, ENTERPRISE | |
| totalUsed | Number | NO | default: 0 | |
| validationsThisMonth | Number | NO | default: 0 | Monthly counter |
| monthAnchor | Date | NO | default: now() | Month boundary tracking |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `{ planType: 1, creditBalance: 1 }` — plan+balance queries

### PendingPayment

**Purpose**: Records of initiated PesaPal payments awaiting IPN confirmation
**Owned by**: User-scoped
**Soft delete**: NO — TTL auto-expire after 24h

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | indexed | FK to User |
| targetPlan | String | NO | Enum: FREE, PRO, TEAM, ENTERPRISE | |
| orderTrackingId | String | NO | unique, indexed | PesaPal order ID |
| amount | Number | NO | | |
| currency | String | NO | default: USD | |
| paidAt | Date | YES | | |
| createdAt | DateTime | NO | timestamps (created only) | |
| TTL index | createdAt | — | expireAfterSeconds: 86400 | Auto-cleanup after 24h |

### Feedback

**Purpose**: User feedback on validation issues (accepted/rejected/rated)
**Owned by**: User-scoped
**Soft delete**: NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | indexed | |
| validationId | String | NO | indexed | |
| issueId | String | NO | indexed | |
| accepted | Boolean | NO | | |
| rating | Number | YES | min: 1, max: 5 | |
| comment | String | YES | maxlength: 1000 | |
| timestamp | Date | NO | indexed | |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `{ userId: 1, timestamp: -1 }` — user feedback history
- `{ issueId: 1, accepted: 1 }` — acceptance rate per issue

### DeviceFingerprint

**Purpose**: Device tracking for abuse protection and machine-locking
**Owned by**: User-scoped
**Soft delete**: NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | indexed | |
| deviceId | String | NO | indexed | Hashed fingerprint |
| ipAddress | String | NO | | |
| userAgent | String | YES | | |
| isBlocked | Boolean | NO | | default: false |
| blockReason | String | YES | | |
| createdAt | DateTime | NO | timestamps (created only) | |
| updatedAt | DateTime | NO (not used) | | createdAt only |

**Indexes**:
- `{ userId: 1, deviceId: 1 }` — unique per user-device pair
- `{ ipAddress: 1, createdAt: -1 }` — IP abuse queries

### ModelProvider

**Purpose**: User-stored BYOK (Bring Your Own Key) API credentials for AI providers
**Owned by**: User-scoped
**Soft delete**: NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| _id | ObjectId | NO | PK (auto) | |
| userId | String | NO | indexed | |
| provider | String | NO | Enum: openai, anthropic, google, azure, openrouter, custom | |
| name | String | NO | maxlength: 80 | |
| apiKey | String | NO | trim | ⚠️ STORED PLAINTEXT |
| defaultModel | String | YES | trim | |
| baseUrl | String | YES | trim | Custom endpoint URL |
| createdAt | DateTime | NO | timestamps | |
| updatedAt | DateTime | NO | timestamps | |

**Indexes**:
- `{ userId: 1, provider: 1, name: 1 }` — user's providers

---

## State Machines Discovered

### Validation State Machine

**Status field**: `Validation.status`
**Type**: Enum string
**Values found**: `queued`, `running`, `succeeded`, `failed`, `canceled`

**Transitions found in code**:
| From | To | Method | File | Guard? | In Transaction? | Side Effects |
|---|---|---|---|---|---|---|
| queued | running | Agenda job start | worker.ts | NO | NO | Concurrency slot acquired |
| running | succeeded | After AI call | worker.ts:91 | NO | NO | Credits deducted, cache written |
| running | failed | Error handler | worker.ts (error paths) | NO | NO | Job marked failed |
| any | canceled | Stream cancel | validate.ts:1153 | NO | NO | Session cleaned up |

**Missing guards**: NO guards on ANY transition — any status can become any other status.

### User State Machine

**Status field**: `User.status`
**Values found**: `active`, `disabled`, `deleted`

**Transitions found in code**:
| From | To | Method | File | Guard? | In Transaction? | Side Effects |
|---|---|---|---|---|---|---|
| active | disabled | Auth middleware check | auth.ts:108 | runtime check only | NO | Blocks API access |
| active | deleted | Admin route | admin.ts:200 | Role check only | NO | Hard deletes user + credits + providers |

**Missing**: No API endpoint to transition `disabled` -> `active` (no un-disabled flow exists)

---

## Database Findings

| Severity | Rule | Table/Column | Finding | Fix |
|---|---|---|---|---|
| P0 | DATA-SEC-001 | ModelProvider.apiKey | API keys stored in plaintext (PLAINTEXT) | Encrypt at rest with AES-256-GCM; decrypt in memory only |
| P0 | DATA-002 | Validation.status | No state machine guard — any status can become any other | Add pre-save validation to enforce valid transitions |
| P0 | DATA-003 | Multiple services | No formal DB migrations — schema is what the code says | Implement migration system or use schema versioning |
| P1 | DATA-005 | User._id | Auto-increment ObjectId leaks record counts & insertion order | Not applicable to MongoDB, but expose only UUID in API responses |
| P1 | DATA-011 | User.emailVerificationCode | Verification code stored in plaintext — can be leaked via API error or log | Store hash only |
| P1 | DATA-012 | No formal migrations | Schema changes applied directly; no rollback path | Adopt MongoDB migration tool (migrate-mongo) |
| P2 | DATA-008 | PendingPayment: no userId+status compound index | Admin queries for user's pending payments scan | Add compound index |
| P2 | DATA-013 | Feedback: no unique constraint on (userId, issueId) | Upsert pattern protects it, but no schema-level guarantee | Add compound unique index |
