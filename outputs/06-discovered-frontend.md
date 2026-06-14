# Discovered Frontend — AI Validator Dashboard

> **Filled by**: Phase 6 of the reverse scan
> **Source**: apps/dashboard/ source files
> **Purpose**: Map every page, user flow, API call, and component

---

## Tech Stack

| Technology | Version | Role |
|---|---|---|
| Next.js | 14.2.35 | Framework (App Router) |
| React | 18.3.1 | UI library |
| Tailwind CSS | 3.4.7 | Styling |
| Axios | 1.12.2 | HTTP client |
| Recharts | 2.12.7 | Charts (billing page) |
| Lucide React | 1.14.0 | Icons |
| Heroicons | 2.2.0 | Icons |
| date-fns | 3.6.0 | Date formatting |
| clsx | 2.1.1 | Class name utilities |

---

## Page Routing

| URL Path | File | Auth Required | Purpose |
|---|---|---|---|
| / (root) | (app/page.tsx?) | Likely redirect | Redirect to /dashboard |
| /dashboard | dashboard/page.tsx | YES (redirects to /login if not auth) | Main dashboard with activity + credits |
| /dashboard/layout.tsx | dashboard/layout.tsx | YES | Shared sidebar/nav layout |
| /about | about/page.tsx | NO | About page |
| /admin | admin/page.tsx | YES (admin role only) | Admin panel |
| /docs/api-reference | docs/api-reference/page.tsx | NO (likely) | API documentation |
| /docs/getting-started | docs/getting-started/page.tsx | NO (likely) | Getting started guide |
| /billing | billing/page.tsx | YES | Billing and plan management |

---

## API Routes (Next.js Server-Side)

| Path | Method | Purpose | Upstream Call |
|---|---|---|---|
| /api/auth/login | POST | Proxy login to API | POST /api/v1/auth/login |
| /api/auth/logout | POST | Clear auth cookies | (local only) |
| /api/auth/me | GET | Get current user | GET /api/v1/auth/me |
| /api/auth/register | POST | Proxy registration | POST /api/v1/auth/register |
| /api/auth/refresh | POST | Refresh access token | POST /api/v1/auth/refresh |
| /api/auth/change-password | POST | Change password | POST /api/v1/auth/change-password |
| /api/auth/profile | PATCH | Update profile | PATCH /api/v1/auth/profile |
| /api/auth/preferences | GET | Get preferences | GET /api/v1/auth/preferences |
| /api/auth/preferences/notifications | PATCH | Update notification prefs | PATCH /api/v1/auth/preferences/notifications |
| /api/auth/resend-verification | POST | Resend verification code | POST /api/v1/auth/resend-verification |
| /api/auth/verify-email | POST | Verify email | POST /api/v1/auth/verify-email |
| /api/health | GET | Health check | GET /api/v1/health |
| /api/v1/[...path] | ALL | Generic proxy to backend | Corresponding API path |
| /api/model-providers | GET | List model providers | GET /api/v1/model-providers |
| /api/model-providers/models | POST | List available models | POST /api/v1/model-providers/models |
| /api/model-providers/test | POST | Test API key | POST /api/v1/model-providers/test |
| /api/model-providers/[id] | DELETE/PATCH | Manage provider | Corresponding API path |

---

## Dashboard Page (/dashboard) Data Flow

1. On mount: Fetch `/api/auth/me` — if not authenticated, redirect to `/login`
2. Fetch `/api/v1/plan/me` — get current plan info
3. Fetch `/api/v1/usage/credits` — get credit balance
4. Fetch `/api/usage/history?days=266` — get ~9 months of activity
5. Poll credits every 30 seconds
6. Listen to `visibilitychange` to refresh credits when tab becomes active

---

## Key Frontend Observations

- All auth API routes use httpOnly cookies (accessToken and refreshToken)
- The generic `/api/v1/[...path]` proxy forwards cookies to backend as Bearer token
- Token refresh is handled automatically on 401 responses in the proxy
- Dashboard has NO client-side routing guard middleware — relies on individual page checks
- The admin page checks role at the page level, not via middleware

---

## Frontend Findings

| Severity | Rule | File:Line | Finding | Fix |
|---|---|---|---|---|
| P1 | FE-001 | dashboard/page.tsx:113-153 | fetch() calls with .catch(() => {}) silence all errors — no user feedback on failures | Show error toasts for failed data loads |
| P1 | FE-002 | dashboard/page.tsx:136 | `/api/usage/history?days=266` — hardcoded 266 days | Use config constant or user preference |
| P1 | FE-003 | dashboard/page.tsx:146 | 30-second polling interval with no cleanup warning — excessive for production | Reduce to 60s or use WebSocket push instead |
| P2 | FE-004 | dashboard | No loading skeleton states — content appears on fetch completion only | Add Suspense boundaries with loading fallbacks |
| P2 | FE-005 | dashboard/page.tsx:250-258 | "Invite Team Members" button has no onClick handler | Implement invite flow or remove button |
| P2 | FE-006 | dashboard | No accessibility labels on activity grid cells | Add aria-labels to grid divs |
