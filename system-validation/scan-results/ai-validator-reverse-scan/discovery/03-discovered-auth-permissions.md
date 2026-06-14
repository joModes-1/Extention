# Discovered Auth & Permissions — AI Validator

> **Filled by**: Phase 3 of the reverse scan
> **Source**: middleware/auth.ts, route files, User model, shared types
> **Purpose**: Map every auth and permission check — and find every gap

---

## Authentication Mechanism

| Aspect | Details |
|---|---|
| Provider | First-party JWT + API Key dual authentication |
| Token type | JWT (HS256 algorithm only) |
| Verification | `authenticate` middleware in middleware/auth.ts |
| Token storage | Cookie (httpOnly) on dashboard; Bearer header for API |
| Access token expiry | 30 minutes (configurable via JWT_EXPIRY) |
| Refresh token expiry | 7 days (configurable via REFRESH_EXPIRY) |
| Token rotation | NO ⚠️ — Refresh tokens are long-lived with no rotation |
| Logout invalidation | NO ⚠️ — No token blacklist, no JWT invalidation mechanism |
| API key hashing | HMAC-SHA256 with API_KEY_HASH_SECRET (falls back to JWT_SECRET) |

**Auth flow (step by step as found in code)**:
1. Request arrives at Express route
2. `authenticate` middleware extracts Bearer token from Authorization header, cookie, or query param
3. Falls back to `x-api-key` header for API key auth
4. JWT: Verify with `jsonwebtoken.verify()` using HS256, check decoded.sub against User.findById()
5. API Key: Hash the provided key, lookup by $or: [legacy apiKeys array, new apiKeyHashes array with $elemMatch]
6. Sets `req.user` with id, email, plan, role, orgId
7. Optionally: `requireAdmin` checks req.user.role === UserRole.ADMIN
8. Optionally: `requirePlan` checks req.user.plan is in allowed plans list
9. Optionally: `optionalAuth` tries to authenticate but doesn't fail if no token

---

## Roles Defined in System

| Role | Where Defined | Description |
|---|---|---|
| USER | @ai-validator/shared/types (UserRole.USER) | Standard user |
| ADMIN | @ai-validator/shared/types (UserRole.ADMIN) | Admin access to stats, user management |
| SUPER_ADMIN | @ai-validator/shared/types (UserRole.SUPER_ADMIN) | Likely exists but not enforced in code |

---

## Permissions / Scopes Defined

No granular permission/scopes system exists. Authorization is role-based only (USER vs ADMIN).

---

## Permission Matrix (as-implemented)

| Action | USER | ADMIN | Public (no auth) |
|---|---|---|---|
| Register | — | — | YES |
| Login | — | — | YES |
| Refresh token | — | — | YES |
| Verify email | — | — | YES |
| Resend verification | — | — | YES |
| Health check | — | — | YES |
| GET /plan/list | — | — | YES |
| GET /plan/ipn | — | — | YES (webhook) |
| GET /api (root docs) | — | — | YES |
| POST /validate/sync | YES | YES | NO |
| GET /validate/result/:jobId | YES (owner) | YES | NO |
| POST /feedback/report | YES | YES | NO |
| PATCH /admin/users/:id/plan | NO | YES | NO |
| DELETE /admin/users/:id | NO | YES | NO |
| All other authenticated routes | YES | YES | NO |

---

## Guard Coverage by Route

| Route File | Auth Guard (authenticate) | Admin Guard (requireAdmin) | Notes |
|---|---|---|---|
| routes/auth.ts | Some routes | NO | Login/register are unauthenticated; /me, /profile, /change-password, /api-key use authenticate |
| routes/validate.ts | YES (most routes) | NO | /discover, /sync, /stream, /async, /batch, /scoped-sync, /code, /text, /design, /stream-session all use authenticate. /stream/:sessionId/status and DELETE /stream/:sessionId do NOT use authenticate ⚠️ |
| routes/admin.ts | YES (via router.use) | YES (via router.use) | All admin routes protected |
| routes/feedback.ts | YES | NO | All routes use authenticate |
| routes/usage.ts | YES | NO | All routes use authenticate |
| routes/modelProviders.ts | YES | NO | All routes use authenticate |
| routes/plan.ts | Some routes | NO | /list and /ipn are public; /me, /upgrade, /verify, /invoices use authenticate |
| routes/agent.ts | YES | NO | POST /plan uses authenticate |
| integrations/autofix/router.ts | YES | NO | All routes use authenticate |
| integrations/github-pr-review/webhook-router.ts | NO | NO | POST /webhook and GET /health are PUBLIC ⚠️ |

---

## Multi-Tenant Isolation Analysis

No formal multi-tenancy is implemented. The `orgId` field exists on User but is not used in any query filters. Data is partitioned by userId only.

| Query | File:Line | Has userId Filter? | userId Source |
|---|---|---|---|
| Usage history | usage.ts:72 | YES | req.user.id (JWT) |
| Feedback list | feedback.ts:107 | YES | req.user.id |
| Model providers list | modelProviders.ts:243 | YES | req.user.id |
| Plan verification | plan.ts:212 | YES | req.user.id |

---

## Auth/Permission Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P0 | SEC-001 | validate.ts:1047 | GET /validate/stream/:sessionId/status — NO auth guard at all | Add authenticate middleware |
| P0 | SEC-001 | validate.ts:1150 | DELETE /validate/stream/:sessionId — NO auth guard at all | Add authenticate middleware |
| P0 | SEC-001 | integrations/github-pr-review/webhook-router.ts | POST /webhook and GET /health — NO auth guard (public) | This is intentional for webhook, but /health is information leakage |
| P1 | SEC-002 | All validate routes | NO permission guard — authenticate is used but not requireAdmin or requirePlan | Add requirePlan where appropriate |
| P1 | SEC-013 | auth.ts:198 | POST /login has NO rate limiting | Add express-rate-limit on login endpoint |
| P1 | SEC-013 | auth.ts:46 | POST /register has NO rate limiting | Add rate limiting to prevent account creation floods |
| P1 | SEC-017 | Entire system | No refresh token rotation — a stolen refresh token is valid for 7 days | Implement refresh token rotation with family tracking |
| P1 | SEC-018 | auth.ts | No logout token invalidation — tokens remain valid until expiry | Add token blacklist / blocklist |
| P2 | SEC-022 | auth.ts:103-105 | API key from req.body in plan.ts:124 (card field accepted) | Accept card details only via authenticated, validated paths |
| P1 | SEC-023 | admin.ts:192-211 | User hard-deletion with User.findByIdAndDelete — no soft-delete, no audit | Use soft-delete (user.status = 'deleted') |
| P2 | SEC-024 | Socket auth | Socket.IO auth accepts API keys, creates synthetic userId with `apikey_user_` prefix | Use proper JWT verification for all socket connections |
