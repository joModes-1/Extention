# Task [NNN]: [Short Descriptive Title]

<!--
This template must be filled out for EVERY implementation task.
All sections are required. "N/A" is acceptable for UI Notes on backend-only tasks.
This file is read by AI agents and developers. Be specific.
-->

## Goal
[One sentence. What is the deliverable of this task?]

Example: "Implement REST endpoints for agency booking submission and operator booking 
approval, with RBAC guards, invoice side effects, and notification triggers."

## Context
[Why does this task exist in the sequence? What does it build on? What does it enable?
2–4 sentences.]

## Requirements Covered
See `project-docs/04-requirements-matrix.md` and `24-traceability-matrix.md`.

This task covers requirements: [FR-001, FR-002, SEC-001, ...]

## Dependencies
[Which previous tasks must be fully complete (passing all tests) before this task starts?]

- task-[NNN]-[name] must be complete

## Files and Areas Likely Affected
[What directories and file patterns will change?]

- `apps/backend/src/modules/[module]/`
- `apps/frontend/src/app/(workspace)/[route]/`
- `apps/backend/prisma/schema.prisma` (if schema changes)
- `apps/backend/prisma/migrations/` (if schema changes)

## Instructions
<!--
Write numbered steps. Specific enough that an AI or developer can implement
without making architectural decisions. Name files, methods, and behaviors.
-->

1. Read the relevant `project-docs/` sections before making changes
2. Inspect the current repository state
3. [Specific implementation step — name the file and what to create]
4. [Specific implementation step]
5. [Specific implementation step — name side effects and transactions]
6. Apply `AuthGuard` and `PermissionGuard` decorators to all protected endpoints
7. Write unit tests for all domain service methods
8. Write integration/API tests for each endpoint (correct status, shape, RBAC 403s)
9. Run verification commands
10. Report any blockers before attempting to work around them

## Constraints
<!-- These are hard prohibitions. Copy them verbatim into every task file. -->

NEVER:
- Hardcode secrets, API keys, passwords, or connection strings in code
- Skip or remove `AuthGuard` / `PermissionGuard` from any protected endpoint
- Store raw payment card data (card numbers, CVV, expiry) in any form
- Remove or weaken input validation on DTOs
- Edit a migration file that has already been applied (`prisma migrate dev` history)
- Implement features listed as Deferred in the requirements matrix
- Query tenant-scoped data without filtering by `companyId` from the authenticated session

## Security Notes
[Copy the security rules from the threat model that apply specifically to this task]

- [Security rule specific to this task]
- [Security rule specific to this task]
- All audit log entries required for this task: [list which events must be audited]
- Rate limiting required on: [list which endpoints in this task need rate limits]

## Data / Database Notes
[DB-specific rules for this task]

- All [state machine name] state transitions must be wrapped in a Prisma transaction
- [Any new migration: name it descriptively — no `migration_001` names]
- Soft delete: set `deleted_at`, never `DELETE` on [entity] records
- Money fields: use `Decimal` type, never `Float`

## API Notes
[API conventions for this task]

- Base path: `/api/v1/[module]`
- All endpoints must return the standard error shape on failure
- All list endpoints must return paginated shape `{ items, page, pageSize, total, totalPages }`
- OpenAPI `@ApiOperation` and `@ApiResponse` decorators required on all public endpoints

## UI Notes
[UI patterns for this task, if applicable. Write N/A for backend-only tasks.]

- Use existing shadcn/ui components; do not create new UI primitives
- Every async operation needs: loading state / empty state / error state / success state
- Accessible forms: labels, aria-describedby on error messages, button disabled during submission

## Tests Required
[Specific tests that must exist for this task to be done]

**Unit tests** (domain service methods):
- [ ] [Method name]: [what scenario is tested]
- [ ] [Method name] — error path: [what failure is tested]

**Integration/API tests** (endpoint behaviors):
- [ ] `POST /api/v1/[path]` with valid body → 201 with [shape]
- [ ] `POST /api/v1/[path]` without auth → 401
- [ ] `POST /api/v1/[path]` without [permission] → 403
- [ ] `POST /api/v1/[path]` with invalid body → 400 with validation details
- [ ] `GET /api/v1/[path]` — cross-company access attempt → 403

**Security tests**:
- [ ] [Endpoint] cross-company access blocked (companyId from session, not params)
- [ ] [Endpoint] invalid state transition rejected

## Acceptance Criteria
<!--
Observable, testable behaviors. Write as HTTP assertions or DB state checks.
Not implementation descriptions.
-->

- `POST /api/v1/[path]` with valid data creates [entity] in `[STATE]` state
- `POST /api/v1/[path]` without Authorization header returns 401
- `POST /api/v1/[path]` with [wrong permission] returns 403
- `POST /api/v1/[path]` called twice returns the same result without repeating side effects (idempotent)
- [State transition endpoint] creates a status event record in the same transaction
- [State transition endpoint] triggers the correct notification
- [DB assertion]: [what the database contains after the operation]

## Verification Commands

```bash
pnpm install
pnpm lint          # zero warnings
pnpm typecheck     # zero errors
pnpm test          # all tests green
pnpm build         # build succeeds
pnpm test:e2e      # run if UI/E2E flow affected
```

## Expected Response Format
After completing this task, provide:
1. Summary of what changed (2–4 sentences)
2. List of files created or modified
3. Tests run and results (pass counts)
4. Any blockers encountered
5. Any assumptions made that should be confirmed
6. Follow-up tasks if any

## Stop Conditions
Stop and ask — do not guess — if any of the following are true:

- [ ] A security decision is ambiguous (is this endpoint rate-limited? audited?)
- [ ] A payment calculation is unclear (how exactly is X calculated?)
- [ ] A state transition rule is missing from the project docs
- [ ] This task's API contract conflicts with `project-docs/10-api-specification.md`
- [ ] A required dependency from a previous task is not yet implemented
- [ ] An architecture decision conflicts with `project-docs/07-system-architecture.md`
- [ ] Writing tests would require modifying the production security model
