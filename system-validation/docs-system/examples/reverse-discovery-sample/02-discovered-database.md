# Discovered Database Schema — [PROJECT NAME]

> **Filled by**: Phase 2 of the reverse scan
> **Source**: prisma/schema.prisma, migration files, seed files
> **Purpose**: Complete data model discovered from code

---

## Database Configuration

| Setting | Value |
|---|---|
| Database type | [PostgreSQL / MySQL / SQLite] |
| ORM | [Prisma / TypeORM / Drizzle / raw SQL] |
| Schema file | [path to schema file] |
| Migration count | [number of migrations] |
| Last migration | [name and date] |
| Seeding | [YES/NO — what is seeded] |

---

## Design Principles Found in Code

| Principle | Implemented | Notes |
|---|---|---|
| UUID primary keys | YES / NO / PARTIAL | [which tables use int IDs] |
| Soft delete (deletedAt) | YES / NO / PARTIAL | [which tables are missing it] |
| Timestamps (createdAt/updatedAt) | YES / NO / PARTIAL | [which tables are missing] |
| Decimal for money | YES / NO / PARTIAL | [any Float money fields] |
| FK indexes | YES / NO / PARTIAL | [which FKs are unindexed] |
| Enum for status fields | YES / NO / PARTIAL | [any unconstrained status strings] |

---

## Tables / Models

### [table_name]

**Purpose**: [what this table stores]
**Owned by**: [company-scoped / platform-level / shared]
**Soft delete**: YES (deletedAt) / NO

| Column | Type | Nullable | Constraint | Notes |
|---|---|---|---|---|
| id | [UUID/CUID/Int] | NO | PK | ⚠️ if Int autoincrement |
| [column] | [type] | YES/NO | [UNIQUE/FK/CHECK/etc] | [flag if Float money] |
| status | [Enum/String] | NO | [CHECK constraint?] | ⚠️ if unconstrained string |
| createdAt | DateTime | NO | DEFAULT now() | |
| updatedAt | DateTime | NO | @updatedAt | |
| deletedAt | DateTime? | YES | | |

**Indexes**:
- [column(s)] — [purpose/query it serves]

**Foreign keys**:
- [column] → [table.column] ON DELETE [CASCADE/SET NULL/RESTRICT]

**Missing indexes** (detected from service code queries):
- ⚠️ `[column]` — used in WHERE at [file:line] but no index

---

## State Machines Discovered

### [Entity Name] State Machine

**Status field**: `[table].[column]`
**Type**: [Enum name / unconstrained String]
**Values found**: `[VALUE_A]`, `[VALUE_B]`, `[VALUE_C]`

**Transitions found in code**:

| From | To | Method | File | Guard? | In Transaction? | Side Effects |
|---|---|---|---|---|---|---|
| [STATE_A] | [STATE_B] | [methodName()] | [file:line] | YES/NO | YES/NO | [invoice created, notification sent, etc.] |

**Transitions that are MISSING a guard** (any status → any status allowed):
- ⚠️ [file:line] — sets status without checking current status first

**Transitions that are MISSING from expected flow** (should exist but not found):
- ⚠️ Expected `[STATE_X] → [STATE_Y]` but no code found

---

## Domain Events Found

| Event (implied) | Trigger | Side Effects Found | Side Effects Missing |
|---|---|---|---|
| [BookingApproved] | [method at file:line] | [invoice created] | ⚠️ [notification not found] |

---

## Migration Health

| Check | Status | Details |
|---|---|---|
| Migrations applied in order | YES/NO | |
| Any migration edited after commit | YES/NO | [list edited migrations] |
| All models have a migration | YES/NO | [models added directly to schema without migration] |
| Seed file exists and works | YES/NO | |

---

## Database Findings

| Severity | Rule | Table/Column | Finding | Fix |
|---|---|---|---|---|
| P0 | DATA-001 | [table.amount] | Float used for money field | Change to Decimal(19,4) |
| P0 | DATA-002 | [table.status] | No guard on state transition | Add status check before update |
| P0 | DATA-003 | [service:line] | Related records not in transaction | Wrap in prisma.$transaction() |
| P1 | DATA-005 | [table.id] | Auto-increment integer PK | Change to UUID |
| P1 | DATA-008 | [table.foreignKeyCol] | FK column missing index | Add @@index([col]) |
| P1 | DATA-011 | [migration file] | Migration edited after apply | Write corrective migration |
