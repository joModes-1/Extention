# Discovered Frontend — [PROJECT NAME]

> **Filled by**: Phase 6 of the reverse scan
> **Source**: All page.tsx files, layout.tsx, middleware.ts, API client, components
> **Purpose**: Every page, every route protection, every API call

---

## Route Tree

| Route | File | Auth Required | Role Required | API Calls Made |
|---|---|---|---|---|
| [/] | [page.tsx path] | YES/NO | [role or none] | [endpoint list] |
| [/dashboard] | [path] | YES | [role] | [endpoints] |
| [/[dynamic]] | [path] | YES | [role] | [endpoints] |

---

## Route Protection Mechanism

| Mechanism | Implemented | Notes |
|---|---|---|
| Middleware (middleware.ts) | YES/NO | [what it protects] |
| Layout-level auth check | YES/NO | [which layouts] |
| Page-level redirect | YES/NO | [pattern used] |
| Server-side session check | YES/NO | ⚠️ if client-side only |

**Routes with client-side-only protection** (no server-side verify):
- ⚠️ `[route]` — protected by [client condition] only, no server verification

---

## Page Inventory

### [/route-path]

**Purpose**: [what the user does on this page]
**Auth**: [public / requires login / requires role]
**Data fetched**: [endpoint(s) called, when]

**Forms on this page**:
| Form | Fields | Validation | Submits To |
|---|---|---|---|
| [form name] | [field list] | [validation found] | [POST /endpoint] |

**States handled**:
- Loading: [YES/NO — how shown]
- Empty: [YES/NO — what shown]
- Error: [YES/NO — what shown]
- ⚠️ Missing state: [which state is not handled]

---

## API Client Analysis

| Aspect | Details |
|---|---|
| API client file | [path] |
| Base URL source | [env var / hardcoded ⚠️] |
| Auth header | [how Bearer token is attached] |
| Error handling | [global handler / per-call / none ⚠️] |
| Endpoints called | [full list from client code] |

---

## Environment Variables in Frontend

| Variable | Purpose | Public (NEXT_PUBLIC_)? | Risk |
|---|---|---|---|
| [VAR] | [purpose] | YES/NO | ⚠️ if secret exposed as NEXT_PUBLIC_ |

---

## Frontend Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | SEC-003 | [file:line] | API key in NEXT_PUBLIC_ env var | Move to server-side only |
| P0 | [rule] | [file:line] | Route protected client-side only | Add server-side session check |
| P1 | [rule] | [file:line] | Form allows double-submit (no loading state) | Disable submit button during request |
| P1 | [rule] | [file:line] | API errors displayed raw to user | Catch and show user-friendly message |
| P2 | [rule] | [file:line] | Console.log in production component | Remove |
