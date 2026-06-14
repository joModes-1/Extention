# API Specification — [PROJECT NAME]

## API Design Principles

- **Base path**: `/api/v1` (all endpoints prefixed)
- **Authentication**: Bearer token in `Authorization` header; verified by auth provider
- **Authorization**: every protected endpoint enforces: auth check + permission check + company scope
- **Error shape**: `{ "error": { "code", "message", "details", "requestId" } }`
- **List responses**: `{ "items": [...], "page": 1, "pageSize": 20, "total": 150, "totalPages": 8 }`
- **Filters**: allowlisted query params only (no free-form field queries)
- **Mutations on sensitive resources**: write an audit log entry

## Error Response Example

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields are invalid.",
    "details": [
      { "field": "email", "message": "Enter a valid email address." }
    ],
    "requestId": "req_01HXYZ"
  }
}
```

## HTTP Status Codes Used

| Code | Meaning |
|---|---|
| 200 | Success (GET, PATCH, idempotent POST) |
| 201 | Created (POST that creates a new resource) |
| 400 | Validation error / bad request |
| 401 | Not authenticated (missing or invalid token) |
| 403 | Authenticated but not authorized (wrong role/permission) |
| 404 | Resource not found (or hidden for security) |
| 409 | Conflict (duplicate resource, invalid state transition) |
| 429 | Rate limited |
| 500 | Unexpected server error (do not expose details) |

---

## Endpoints

<!--
Group endpoints by domain. For each endpoint:
  Method | Path | Purpose | Access

Access examples:
  "public, rate-limited"
  "authenticated"
  "permission:packages:manage, approved company"
  "provider signature required, rate-limited"

Use {paramName} for path parameters.
-->

### Public / Auth

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/health` | Liveness probe | public |
| GET | `/health/ready` | Readiness check (DB + deps) | public/ops |
| GET | `/version` | Release metadata | public |
| GET | `/metrics` | Prometheus metrics | ops |
| POST | `/auth/register` | Register company and owner | public, rate-limited |
| POST | `/auth/login` | Authenticate user | public, rate-limited |
| POST | `/auth/logout` | Invalidate session | authenticated |
| POST | `/auth/password/forgot` | Request password reset | public, rate-limited |
| POST | `/auth/password/reset` | Complete password reset | public token |
| GET | `/me` | Current user profile + permissions | authenticated |

### [Domain Module 1]

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/[resource]` | List [resource] | [permission], approved company |
| POST | `/[resource]` | Create [resource] | [permission], approved company |
| GET | `/[resource]/{id}` | Get [resource] detail | [permission], approved company |
| PATCH | `/[resource]/{id}` | Update [resource] | [permission], approved company |
| DELETE | `/[resource]/{id}` | Soft-delete [resource] | [permission], approved company |
| POST | `/[resource]/{id}/[action]` | [State transition action] | [permission], approved company |

### [Domain Module 2]

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/[resource]` | List [resource] | [permission] |
| POST | `/[resource]` | Create [resource] | [permission] |

### Webhooks

| Method | Path | Purpose | Access |
|---|---|---|---|
| POST | `/webhooks/[provider]` | [Provider] event callback | provider signature required, rate-limited |

### Finance

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/finance/invoices` | Invoice list | finance permission |
| GET | `/finance/payments` | Payment list | finance permission |
| GET | `/finance/refunds` | Refund list | finance permission |

### Admin

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/admin/[resource]` | [Description] | admin permission |
| POST | `/admin/[resource]/{id}/[action]` | [Description] | admin permission |
| GET | `/admin/audit-logs` | Audit log list | audit_logs:view |
| GET | `/admin/settings` | Platform settings | admin permission |
| PATCH | `/admin/settings/{key}` | Update setting | settings:manage |

---

## Request/Response Examples

<!--
Write examples for complex or non-obvious endpoints.
-->

### [POST /resource] — Create [Resource]

```json
Request:
{
  "[field1]": "[value]",
  "[field2]": "[value]",
  "[field3]": "[value]"
}

Response 201:
{
  "id": "[uuid]",
  "status": "[initial_state]",
  "[field1]": "[value]",
  "createdAt": "2026-01-01T00:00:00Z"
}

Response 400:
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields are invalid.",
    "details": [{ "field": "[field]", "message": "[reason]" }],
    "requestId": "req_01XYZ"
  }
}

Response 403:
{
  "error": { "code": "FORBIDDEN", "message": "[reason]" }
}
```

---

## Validation & Idempotency Notes

<!--
Document every non-obvious validation rule and every idempotency behavior.
These are the rules that won't be guessed from the endpoint list alone.
-->

- **[Endpoint]**: [Non-obvious validation rule]
- **[Endpoint]**: [Idempotency behavior on duplicate call]
- **Webhook endpoints**: store provider event IDs; duplicate events return 200 without side effects
- **Payment checkout**: reject any raw card fields (cardNumber, cvc, expiry)
- **[State transition endpoint]**: [what happens on duplicate call]
- **[Document endpoint]**: signed URL expires in [N] minutes; not reusable

---

## API Surface Summary

| Module | Endpoint Count | Notes |
|---|---|---|
| Public/Auth | [n] | Rate-limited |
| [Module 1] | [n] | Company-scoped |
| [Module 2] | [n] | Company-scoped |
| Webhooks | [n] | Signature required |
| Finance | [n] | Finance role only |
| Admin | [n] | Admin role only |
| **Total** | **[n]** | |
