# Discovered API Endpoints — [PROJECT NAME]

> **Filled by**: Phase 4 of the reverse scan
> **Source**: All `*.controller.ts` files, route registrations, DTO files
> **Purpose**: Complete inventory of every HTTP endpoint actually implemented in the system

---

## API Conventions Found in Code

| Convention | Implemented | Details |
|---|---|---|
| Global prefix | YES / NO | `/api/v1` or none found |
| Auth mechanism | [JWT / Clerk / Session / Custom] | [How verified] |
| Error shape | [Standard / Inconsistent / None] | [Actual shape used] |
| List response shape | [Paginated / Flat / Inconsistent] | [Actual shape] |
| OpenAPI/Swagger | YES / NO | `/api/docs` or not configured |
| Rate limiting | YES / NO / PARTIAL | [Which endpoints] |

---

## Global Middleware & Guards

| Guard/Middleware | Applied | Where |
|---|---|---|
| AuthGuard | [Global / Per-controller / Missing] | |
| PermissionGuard | [Global / Per-controller / Missing] | |
| ThrottlerGuard | [Global / Per-controller / Missing] | |
| ValidationPipe | [Global / Missing] | |
| Helmet | [Yes / No] | main.ts |
| CORS | [Configured / Wildcard / Missing] | |

---

## Endpoint Inventory

### Public / Auth Endpoints

| Method | Path | Purpose | Guards | DTO | Rate Limited | Flags |
|---|---|---|---|---|---|---|
| [GET] | [/health] | [Liveness] | none | none | no | |
| [POST] | [/auth/login] | [Authenticate user] | none | [LoginDto] | [YES/NO] | ⚠️ if no rate limit |
| [POST] | [/auth/register] | [Register] | none | [RegisterDto] | [YES/NO] | |

### [Module Name] Endpoints

| Method | Path | Purpose | Guards | DTO | Side Effects | Flags |
|---|---|---|---|---|---|---|
| [POST] | [/path] | [Purpose] | [Guards] | [DTO name] | [What gets written/sent] | [Any flags] |

---

## Endpoint Detail (for complex endpoints)

### [METHOD] [PATH]

**Purpose**: [What this endpoint does]
**Guards**: [Exact guard class names applied]
**Permission required**: [Exact permission string checked]
**DTO**: [DTO class name and its fields with validation rules]

**Request body**:
```json
{
  "field": "type — validation rule"
}
```

**Response 2xx**:
```json
{
  "field": "value"
}
```

**Side effects**:
- [DB table written]
- [Notification triggered]
- [Audit log created — YES/NO]

**Error cases**:
- 400: [condition]
- 401: [condition]
- 403: [condition]
- 404: [condition]
- 409: [condition — invalid state transition, duplicate, etc.]

**Idempotency**: [YES — what happens on duplicate call / NO — duplicate causes side effect]

**Flags**: [Any findings from the flaw detection rules]

---

## Endpoint Count Summary

| Module | Endpoint Count | Missing Auth | Missing Permission | Not Idempotent | No Validation |
|---|---|---|---|---|---|
| Public/Auth | | | | | |
| [Module 1] | | | | | |
| [Module 2] | | | | | |
| Webhooks | | | | | |
| Admin | | | | | |
| **Total** | | **P0** | **P0** | **P1** | **P1** |

---

## Endpoints Missing from Expected Inventory

> Compare what was found against what the system is supposed to do.
> List every capability that exists as a user-facing feature but has no corresponding endpoint.

| Missing Endpoint | Expected Purpose | Evidence it should exist |
|---|---|---|
| [METHOD /path] | [What it should do] | [Where in the UI or business logic it's referenced] |

---

## Security Findings from This Phase

| Severity | Rule | Endpoint | Finding |
|---|---|---|---|
| P0 | SEC-001 | [METHOD /path] | No auth guard |
| P0 | SEC-002 | [METHOD /path] | Auth but no permission check |
| P0 | SEC-003 | [METHOD /path] | companyId from request body |
| P1 | API-001 | [METHOD /path] | No DTO validation |
| P1 | API-003 | [METHOD /path] | Not idempotent |
| P1 | API-007 | [METHOD /path] | No audit log for sensitive mutation |
