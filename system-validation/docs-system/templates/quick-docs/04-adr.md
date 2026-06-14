# Architecture Decision Records — [PROJECT NAME]

<!--
Write one ADR per major technology or architecture decision.
Use the format below for each ADR.
Decisions that need an ADR:
  - Frontend framework
  - Backend framework
  - Database + ORM
  - API style (REST vs GraphQL)
  - Authentication provider
  - Architecture pattern (monolith vs microservices)
  - Hosting platform
  - Testing strategy
  - State management (frontend)
  - File storage
  - Background jobs
  - Any decision where "why didn't we use X?" would be a valid question 6 months later
-->

---

## ADR-001: [Frontend Framework]

**Status**: Accepted

**Context**
[Why did this decision need to be made? What requirements drove it?]

**Decision**
[What was chosen and the key reason in one sentence]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| [Option A] | [Specific reason] |
| [Option B] | [Specific reason] |

**Consequences**
- Gain: [What we get from this choice]
- Manage: [What we must handle as a result of this choice]

**Review Trigger**
[Under what conditions would we reconsider this decision?]

---

## ADR-002: [Backend Framework]

**Status**: Accepted

**Context**
[Why did this decision need to be made?]

**Decision**
[What was chosen]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| [Option A] | [Reason] |
| [Option B] | [Reason] |

**Consequences**
- Gain: [What we get]
- Manage: [What we must handle]

**Review Trigger**
[Conditions for reconsideration]

---

## ADR-003: [Database + ORM]

**Status**: Accepted

**Context**
[Why did this decision need to be made?]

**Decision**
[What was chosen]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| [Option A] | [Reason] |
| [Option B] | [Reason] |

**Consequences**
- Gain: [What we get]
- Manage: [What we must handle]

**Review Trigger**
[Conditions for reconsideration]

---

## ADR-004: [API Style]

**Status**: Accepted

**Context**
[Why did this decision need to be made?]

**Decision**
[What was chosen: REST /api/v1 | GraphQL | tRPC | gRPC]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| [Option A] | [Reason] |
| [Option B] | [Reason] |

**Consequences**
- Gain: [What we get]
- Manage: [What we must handle]

**Review Trigger**
[Conditions for reconsideration]

---

## ADR-005: [Authentication]

**Status**: Accepted

**Context**
[This system needs: user identity management (sign-up, login, sessions, MFA) AND business-level authorization (company scoping, role-based permissions). These are different concerns.]

**Decision**
[What was chosen: Clerk / Auth0 / Supabase Auth / first-party JWT]
[How business authorization is handled separately]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| First-party JWT sessions | [Reason] |
| [Other option] | [Reason] |

**Consequences**
- Gain: [What we get]
- Manage: [What we must handle]

**Review Trigger**
[Conditions for reconsideration]

---

## ADR-006: [Architecture Pattern]

**Status**: Accepted

**Context**
[Why: speed of MVP development vs operational complexity]

**Decision**
[Modular monolith / Microservices / Serverless]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| Microservices | [Reason — usually: too much operational complexity for MVP] |
| [Other option] | [Reason] |

**Consequences**
- Gain: [What we get]
- Manage: [Module boundaries must be enforced by convention, not infrastructure]

**Review Trigger**
[At what scale or team size would microservices become appropriate?]

---

## ADR-007: [Hosting Platform]

**Status**: Accepted

**Context**
[What are the operational constraints? Team size? Ops expertise?]

**Decision**
[Render / Railway / AWS / GCP / VPS]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| [Option A] | [Reason] |
| [Option B] | [Reason] |

**Consequences**
- Gain: [What we get — usually: simpler operations, managed infrastructure]
- Manage: [Uptime/tier constraints, vendor lock-in risk]

**Review Trigger**
[At what scale or compliance requirement would we migrate?]

---

## ADR-008: [Testing Strategy]

**Status**: Accepted

**Context**
[What is the risk profile? What types of bugs are most costly?]

**Decision**
[Coverage target %: backend/core logic] 
[Test types: unit / integration / API / E2E]
[E2E framework: Playwright / Cypress]

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| Manual testing only | High regression risk; doesn't scale |
| [Other option] | [Reason] |

**Consequences**
- Gain: [Regression safety, documentation via tests]
- Manage: [CI must remain fast; tests must be maintained]

**Review Trigger**
[Coverage target review after 3 months of development]

---

## ADR-009: [File Storage]

**Status**: Accepted

**Context**
[Need to store: public media (images) and private documents (passports, contracts). Different access models required.]

**Decision**
[Cloudflare R2 / AWS S3 / Azure Blob]
Access model: public bucket for media, private bucket with signed URLs for documents.

**Alternatives Considered**
| Option | Why rejected |
|---|---|
| Local disk storage | Not horizontally scalable; no CDN |
| [Other option] | [Reason] |

**Consequences**
- Gain: [Scalable, cheap egress, S3-compatible]
- Manage: [Signed URL generation; private bucket discipline; key rotation]

**Review Trigger**
[Data residency requirements that mandate specific regions]

---

## ADR-010: [Background Jobs]

**Status**: Proposed

**Context**
[Some operations (email, webhook processing, report generation) could be asynchronous. MVP question: synchronous or async from the start?]

**Decision**
[Queue-ready service interfaces in MVP; add BullMQ/Redis/Temporal when async volume requires]

**Consequences**
- Gain: [MVP simplicity; no Redis dependency]
- Manage: [Service interfaces must be designed for future async; no direct inline execution of long operations]

**Review Trigger**
[When email delivery or webhook processing latency affects user experience]
