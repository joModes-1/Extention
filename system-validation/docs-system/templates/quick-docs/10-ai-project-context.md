# CODEX_PROJECT_CONTEXT.md — Template

<!--
INSTRUCTIONS FOR FILLING THIS TEMPLATE:
- This file is read by an AI agent before EVERY task
- It must be SHORT (≤ 2 pages / 400 words)
- Every sentence must be concrete and project-specific
- No vague language — name the actual technologies, actual roles, actual workflows
- If it takes longer than 2 minutes to read, it's too long
-->

# [Project Name] — Project Context

## What the System Does

[2–3 sentences. Concrete. Specific. Name the user types and what they do.]

Example format:
"The system is a [type] platform. [User type A] can [primary action]; 
[user type B] can [primary action] after [condition]; [role C] [governs/reconciles/approves].
[Key flow: A happens → B happens → C happens.]"

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | [Next.js 14 + TypeScript + Tailwind + shadcn/ui] |
| Backend | [NestJS + TypeScript + REST /api/v1] |
| Database | [PostgreSQL + Prisma ORM] |
| Auth | [Clerk for identity; PostgreSQL/Prisma for RBAC and approval gates] |
| Storage | [Cloudflare R2 — private bucket for documents, public bucket for media] |
| Email | [Resend] |
| Payments | [Stripe (cards) + [Other provider] (mobile money) — hosted checkout only] |
| Maps | [Google Maps API] |
| Monitoring | [Sentry] |
| CI/CD | [GitHub Actions] |
| Hosting | [Render / Railway] |

## Security Model

- **Multi-tenant isolation**: All data queries filter by `companyId` from the authenticated session — never from request parameters
- **RBAC**: Company-scoped roles and permissions; every protected endpoint checks auth + permission + company approval status
- **MFA**: Required for [Super Admin, Finance] roles
- **Payments**: Hosted checkout only; no raw card data stored anywhere in the system
- **Documents**: Private R2 bucket; all access through signed short-lived URLs after RBAC check
- **Webhooks**: All provider webhooks verified with signing secret before processing
- **Audit**: Every auth event, company decision, booking change, payment, document access, admin action logged to audit_logs

## Primary MVP Workflows

1. **Registration → Approval**: Company registers → email verified → admin approves → company can transact
2. **[Core workflow 2]**: [Trigger] → [steps] → [outcome]
3. **[Core workflow 3]**: [Trigger] → [steps] → [outcome]
4. **[Core workflow 4]**: [Trigger] → [steps] → [outcome]
5. **[Core workflow 5]**: [Trigger] → [steps] → [outcome]

## Key Rules

- [Business rule 1 that affects every implementation decision]
- [Business rule 2]
- [Business rule 3]
- [Business rule 4]

---
<!--
EXAMPLE (from tourism project):

# EU B2B Tourism Portal — Project Context

The system is a B2B tourism portal. Operators publish packages; agencies manage 
clients and request bookings; operators approve before payment; agency pays through 
Stripe/Pesapal; webhooks confirm payment; finance/admin reconcile invoices, refunds, 
commissions, payouts; documents are stored in Cloudflare R2; admins govern 
companies/users/settings/audit.

Stack: Next.js, NestJS, PostgreSQL, Prisma, REST, Tailwind/shadcn, R2, Resend,
Google Maps, Stripe, Pesapal, Sentry, Docker, GitHub Actions, Render/Railway.

Security: company-scoped RBAC, MFA privileged roles, signed URLs for private 
documents, verified webhooks, no raw cards, rate limits, audit logs.

Primary MVP workflows: 
1. registration/approval
2. package creation/publishing
3. package search
4. client/traveler management
5. booking submit/approve/pay/confirm
6. document upload/download
7. admin/finance dashboards

Key Rules:
- Admin approval required before any company can transact
- Payment only after operator approves the booking
- No raw card data anywhere — hosted checkout only
- Every booking/payment/refund state transition is a DB transaction
-->
