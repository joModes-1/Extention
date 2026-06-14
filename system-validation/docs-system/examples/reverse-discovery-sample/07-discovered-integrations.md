# Discovered Integrations — [PROJECT NAME]

> **Filled by**: Phase 7 of the reverse scan
> **Source**: Webhook handlers, payment files, email service, storage service, external HTTP calls

---

## Integration Inventory

| Service | Purpose | Used For | Credentials Location | Notes |
|---|---|---|---|---|
| [Stripe] | [payment processing] | [checkout, refunds] | [env var name] | |
| [Resend] | [transactional email] | [notifications] | [env var name] | |
| [R2/S3] | [file storage] | [documents, media] | [env var name] | |

---

## Payment Integration

**Provider(s)**: [Stripe / Pesapal / PayPal / other]
**Checkout model**: [Hosted (redirect) / Embedded / Raw card ⚠️]
**Flow documented in code**:

1. [Checkout initiation: file:line]
2. [Redirect to provider]
3. [Webhook received at: endpoint]
4. [Webhook verified: YES/NO ⚠️]
5. [State transition triggered: file:line]
6. [Idempotency key: used/not used ⚠️]

**Webhook security**:
| Check | Implemented | File:Line |
|---|---|---|
| Signature verification | YES/NO ⚠️ | |
| Event ID stored for idempotency | YES/NO ⚠️ | |
| Processing in transaction | YES/NO ⚠️ | |
| Secrets differ staging vs prod | YES/NO ⚠️ | |

---

## Email Integration

**Provider**: [Resend / SendGrid / SES / SMTP]
**Events that trigger emails**:

| Event | Template | Recipient | File:Line |
|---|---|---|---|
| [CompanyApproved] | [template name] | [company owner] | |
| [BookingSubmitted] | [template] | [operator] | |

**Email error handling**: [retry / fail silently ⚠️ / logged]

---

## File Storage Integration

**Provider**: [Cloudflare R2 / AWS S3 / Azure Blob]
**Buckets**:
| Bucket | Access | Purpose |
|---|---|---|
| [bucket name] | PUBLIC ⚠️ / PRIVATE | [what's stored here] |

**Signed URL implementation**:
- Generated at: [file:line]
- Expiry: [duration — ⚠️ if days, should be minutes]
- RBAC check before generation: YES/NO ⚠️
- Object key exposed to client: YES ⚠️ / NO

---

## Integration Findings

| Severity | Rule | Integration | File:Line | Finding | Fix |
|---|---|---|---|---|---|
| P0 | SEC-008 | Stripe webhook | [file:line] | No signature verification | Verify with stripe.webhooks.constructEvent() |
| P0 | SEC-010 | [provider] webhook | [file:line] | Not idempotent | Store event ID with unique constraint |
| P0 | SEC-011 | R2 | [file:line] | Private docs in public bucket | Move to private bucket, use signed URLs |
| P0 | SEC-012 | Stripe | [env config] | Same webhook secret staging/prod | Use separate secrets per environment |
| P1 | [rule] | Email | [file:line] | Errors swallowed silently | Log and alert on delivery failures |
| P1 | [rule] | HTTP clients | [file:line] | No timeout on external calls | Add timeout: 10000ms |
