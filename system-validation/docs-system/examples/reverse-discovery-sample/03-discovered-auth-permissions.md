# Discovered Auth & Permissions — [PROJECT NAME]

> **Filled by**: Phase 3 of the reverse scan
> **Source**: auth module, guard files, controller decorators, role/permission definitions
> **Purpose**: Map every auth and permission check — and find every gap

---

## Authentication Mechanism

| Aspect | Details |
|---|---|
| Provider | [Clerk / Auth0 / First-party JWT / Session-based] |
| Token type | [JWT / Opaque / Session cookie] |
| Verification | [Where and how tokens are verified] |
| Token storage | [Cookie / localStorage / memory] |
| Access token expiry | [duration — ⚠️ if > 24h] |
| Refresh token expiry | [duration] |
| Token rotation | [YES / NO — ⚠️ if NO] |
| Logout invalidation | [YES / NO — ⚠️ if NO] |

**Auth flow (step by step as found in code)**:
1. [Step derived from reading auth.service.ts and guards]
2. [...]

---

## Roles Defined in System

| Role | Where Defined | Description |
|---|---|---|
| [ROLE_NAME] | [file:line] | [what this role can do] |

---

## Permissions / Scopes Defined

| Permission String | Where Defined | What It Gates |
|---|---|---|
| [permission:action] | [file:line] | [what operations require this] |

---

## Permission Matrix (as-implemented)

> Derived from reading every controller guard + permission check in code
> Y = allowed, N = denied, O = owner-scoped only

| Action | [Role A] | [Role B] | [Role C] | [Role D] |
|---|---|---|---|---|
| [action] | Y/N/O | Y/N/O | Y/N/O | Y/N/O |

---

## Guard Coverage by Controller

| Controller | Auth Guard | Permission Guard | Tenant Scope | Notes |
|---|---|---|---|---|
| [ControllerName] | YES/NO ⚠️ | YES/NO ⚠️ | YES/NO ⚠️ | |

---

## Multi-Tenant Isolation Analysis

| Query | File:Line | Has companyId Filter? | companyId Source |
|---|---|---|---|
| [findMany on company-scoped table] | [file:line] | YES / NO ⚠️ | [session / params ⚠️ / body ⚠️] |

---

## MFA Enforcement

| Role | MFA Required | Enforced Where | Notes |
|---|---|---|---|
| [Super Admin] | YES/NO | [file:line] | ⚠️ if required but not enforced |

---

## Auth/Permission Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | SEC-001 | [file:line] | [Controller] method has no auth guard | Add @UseGuards(AuthGuard) |
| P0 | SEC-002 | [file:line] | Auth guard present, no permission guard | Add PermissionGuard |
| P0 | SEC-003 | [file:line] | companyId from req.body | Derive from session: req.user.companyId |
| P0 | SEC-004 | [file:line] | Query missing companyId filter | Add where: { companyId } |
| P1 | SEC-013 | [file:line] | No rate limit on login endpoint | Add @Throttle(5, 60) |
| P1 | SEC-017 | [file:line] | Admin role, no MFA enforcement | Enforce MFA for privileged roles |
