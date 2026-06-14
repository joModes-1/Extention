# Software Requirements Specification — [PROJECT NAME]

## Scope
[2–3 sentences: what the system covers and what it excludes]

## Definitions
[Key terms used in this document]

- **[Term]**: [Definition]
- **[Term]**: [Definition]
- **[Term]**: [Definition]

## Requirements

<!-- 
ID naming convention:
  FR-xxx  = Functional Requirement
  DATA-xxx = Data Requirement
  INT-xxx  = Integration Requirement
  SEC-xxx  = Security Requirement
  NFR-xxx  = Non-Functional Requirement
  UI-xxx   = UI Requirement

Priority: P0 (launch blocker) | P1 (important) | P2 (nice to have)
-->

| ID | Type | Requirement | Priority | Module/Role | Task | Test |
|---|---|---|---|---|---|---|
| FR-001 | Functional | [Single testable requirement statement] | P0 | [Module] | task-00x | TC-XXX-001 |
| FR-002 | Functional | [Single testable requirement statement] | P0 | [Module] | task-00x | TC-XXX-002 |
| FR-003 | Functional | [Single testable requirement statement] | P0 | [Module] | task-00x | TC-XXX-003 |
| FR-004 | Functional | [Single testable requirement statement] | P1 | [Module] | task-00x | TC-XXX-004 |
| FR-005 | Functional | [Single testable requirement statement] | P1 | [Module] | task-00x | TC-XXX-005 |
| DATA-001 | Data | [Single testable data requirement] | P0 | Data | task-00x | TC-DATA-001 |
| DATA-002 | Data | [Single testable data requirement] | P0 | Data | task-00x | TC-DATA-002 |
| INT-001 | Integration | [External service integration requirement] | P0 | [Module] | task-00x | TC-INT-001 |
| INT-002 | Integration | [External service integration requirement] | P1 | [Module] | task-00x | TC-INT-002 |
| SEC-001 | Security | [Single testable security requirement] | P0 | Auth | task-00x | TC-SEC-001 |
| SEC-002 | Security | [Single testable security requirement] | P0 | API | task-00x | TC-SEC-002 |
| SEC-003 | Security | [Single testable security requirement] | P0 | API | task-00x | TC-SEC-003 |
| NFR-001 | Non-functional | [Measurable performance/quality requirement with a number] | P1 | [Area] | task-00x | TC-PERF-001 |
| NFR-002 | Non-functional | [Measurable quality target] | P1 | [Area] | task-00x | TC-PERF-002 |
| UI-001 | UI | [Measurable UI/accessibility requirement] | P0 | Frontend | task-00x | TC-UI-001 |

<!--
Writing good requirements:
GOOD: "FR-010: Agencies submit booking requests with traveler IDs, dates, and preferences; booking enters PENDING state"
BAD:  "Users can manage bookings"

GOOD: "NFR-002: Primary pages target p95 ≤ 3s under 1,000 concurrent users"
BAD:  "The system should be fast"

GOOD: "SEC-004: No raw card data stored anywhere; only hosted checkout provider references"
BAD:  "Payments must be secure"

Rules:
- One requirement per row
- No compound requirements ("shall do A and B" → split into two rows)
- Every requirement must be testable
- Task and Test columns can be filled in during Layer 5
-->

## External Interfaces
[List all external systems this application interfaces with]

- [System name]: [what it provides or receives]
- [System name]: [what it provides or receives]

## Constraints
[Non-negotiable technical and business constraints]

- [Constraint 1]
- [Constraint 2]
- [Constraint 3]

## Assumptions and Dependencies
See `23-open-questions-and-assumptions.md`.

## Requirement Count Summary

| Type | P0 | P1 | P2 | Total |
|---|---|---|---|---|
| Functional (FR) | | | | |
| Data (DATA) | | | | |
| Integration (INT) | | | | |
| Security (SEC) | | | | |
| Non-Functional (NFR) | | | | |
| UI (UI) | | | | |
| **Total** | | | | |
