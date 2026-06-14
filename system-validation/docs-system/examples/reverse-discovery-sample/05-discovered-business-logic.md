# Discovered Business Logic — [PROJECT NAME]

> **Filled by**: Phase 5 of the reverse scan
> **Source**: All *.service.ts files, domain utilities, event handlers
> **Purpose**: Every service method documented — what the system actually does

---

## Service Inventory

| Service | File | Method Count | Has Tests? | Notes |
|---|---|---|---|---|
| [ServiceName] | [path/to/service.ts] | [n] | YES/NO | |

---

## Service Methods

### [ServiceName]

#### [methodName](params): ReturnType

**Purpose**: [What this method does in plain language]
**Called by**: [Which controller(s) or other service(s) call this]

| Aspect | Detail |
|---|---|
| Reads from DB | [list of models/tables queried] |
| Writes to DB | [list of models/tables modified] |
| In transaction | YES / NO ⚠️ (flag if multiple writes and no transaction) |
| External calls | [Stripe / Resend / R2 / none] |
| Triggers | [notifications sent, events emitted, audit logs written] |
| Business guards | [what conditions are checked before proceeding] |
| Error cases | [what exceptions are thrown and why] |

**Business rules enforced**:
- [rule 1 found in code]
- [rule 2 found in code]

**Flags**:
- ⚠️ [Any flaw found — reference rule ID from 03-flaw-detection-rules.md]

---

## Business Rules Found in Code

> Every `if` condition that enforces a business constraint, every `throw` that represents a domain rule violation

| Rule | Location | Description |
|---|---|---|
| [rule description] | [file:line] | [what condition is checked, what error is thrown] |

---

## Business Rules That Should Exist But Don't

> Expected business rules based on the domain, not found enforced in code

| Expected Rule | Why It Should Exist | Where It's Missing |
|---|---|---|
| [description] | [business reason] | [service method that should check it] |

---

## Reconstructed State Machines

> Built from reading all status-setting code across all services

### [Entity] Workflow

```
[STATE_A]
  ↓ [methodName() at service.ts:line]
  ↓ Guard: [what is checked]
  ↓ Side effects: [what else happens]
[STATE_B]
  ↓ [methodName() at service.ts:line]
  ↓ Guard: [MISSING ⚠️]
  ↓ Side effects: [notification sent / invoice created]
[STATE_C]
```

**Transitions with missing guards**: [list]
**Transitions with missing side effects**: [list]
**Transitions not in a transaction**: [list]

---

## Cross-Cutting Concerns Found

| Concern | Implemented | Where | Quality |
|---|---|---|---|
| Audit logging | YES / NO / PARTIAL | [service methods that log] | [consistent / inconsistent] |
| Notifications | YES / NO / PARTIAL | [service methods that notify] | |
| Commission accrual | YES / NO / PARTIAL | [where commissions are calculated] | |
| Soft delete filtering | YES / NO / PARTIAL | [where deletedAt is filtered] | |

---

## Business Logic Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | LOGIC-001 | [file:line] | Float arithmetic on money | Use Decimal.js |
| P0 | LOGIC-002 | [file:line] | Business logic in controller | Move to service |
| P0 | DATA-002 | [file:line] | State transition with no guard | Add status check |
| P0 | DATA-003 | [file:line] | Multiple writes without transaction | Wrap in $transaction |
| P1 | LOGIC-003 | [file:line] | Missing required side effect | Add [notification/audit/invoice] |
| P1 | LOGIC-004 | [file:line] | Hardcoded business value | Move to config/settings |
