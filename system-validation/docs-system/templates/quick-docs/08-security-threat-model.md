# Security Requirements & Threat Model — [PROJECT NAME]

## Sensitive Assets

<!--
List every piece of sensitive data the system handles. Be exhaustive.
Categories: authentication, financial, PII, business data, infrastructure secrets.
-->

**Authentication & Session**
- Passwords / password hashes
- Session tokens, refresh tokens, access tokens
- MFA secrets, TOTP codes, recovery codes
- Email verification tokens, password reset tokens

**Financial**
- Payment provider references (Stripe charge IDs, etc.)
- Invoice amounts, refund amounts, payout data
- Commission rates, fee structures
- Bank account details (if applicable)

**PII (Personally Identifiable Information)**
- Full names, email addresses, phone numbers
- Passport numbers, national ID numbers
- Visa documents, travel documents
- Emergency contact information
- Date of birth, address

**Business Data**
- Contract terms, booking details
- Pricing (if commercially sensitive)
- Company registration documents

**Infrastructure Secrets**
- Database connection strings
- Storage (R2/S3) access keys and secret keys
- Payment provider webhook signing secrets
- Email provider API keys
- Any third-party API keys
- Document URL signing secrets

---

## Threat Table

<!--
For each threat:
- Threat: what attack could happen?
- Impact: what's the worst outcome if it succeeds?
- Likelihood: Low / Medium / High (how easy is it to execute?)
- Mitigation: what specifically prevents or reduces this attack?
- Verification: how do you confirm the mitigation works?
-->

| Threat | Impact | Likelihood | Mitigation | Verification |
|---|---|---|---|---|
| Credential stuffing / brute force | Account takeover | High | Rate limits on login/reset; strong password hashing (bcrypt ≥ 12); MFA for privileged roles | Auth tests; rate limit tests |
| Cross-tenant IDOR | Data breach — user A reads user B's data | High | All company-scoped queries filter by companyId from authenticated session (never from params) | RBAC tests with cross-company requests |
| Document / file URL leakage | Sensitive data exposure (passports, contracts) | Medium | Private storage only; signed short-lived URLs; URL expiry enforced; access audit logged | Document access tests |
| Webhook forgery | False payment confirmation / state manipulation | Medium | Signature verification on every webhook; reject unverified events | Webhook signature tests |
| Duplicate webhook | Double-processing (double payment, double refund) | High | Unique provider event IDs stored; idempotency key in DB transaction | Idempotency tests |
| File upload abuse | Malware in storage; oversized files consuming storage | Medium | MIME type allowlist; file size limit; private storage; virus scan adapter (future) | Upload validation tests |
| SQL injection | Database compromise | Low | ORM parameterized queries (Prisma); no user input concatenated into raw SQL | Code review; SAST scan |
| Secrets in logs / error responses | Provider compromise; token theft | Medium | Log redaction rules; no secrets in error responses; production 500s are generic | Log audit; error response review |
| Excessive admin / insider abuse | Data theft; unauthorized changes | Medium | Least privilege (roles scoped to need); MFA for admin; immutable audit logs | Permission review; audit log tests |
| Session fixation / token reuse | Account takeover after logout | Low | Rotate tokens on login; invalidate on logout; short token lifetimes | Session management tests |
| [Additional threat specific to your domain] | [Impact] | [Likelihood] | [Mitigation] | [Verification] |

---

## Secure Coding Rules

<!--
Specific rules every developer and AI agent must follow.
Number them — reference them in code review and task files.
-->

1. **Input validation**: Validate all inputs at the API boundary (DTO classes, not just frontend). Reject, don't sanitize.
2. **No hardcoded secrets**: All secrets in environment variables. Never in source code. Never committed.
3. **No sensitive logs**: Never log passwords, tokens, MFA codes, card data, passport data, or private keys.
4. **Server-side authorization**: Enforce all permissions server-side. Client-side checks are display-only.
5. **Parameterized queries**: Use ORM queries for all DB operations. No user-input string concatenation in SQL.
6. **Rate limiting**: Rate-limit all auth, payment, webhook, upload, and sensitive write endpoints.
7. **Password hashing**: bcrypt with cost factor ≥ 12. Never store or log plaintext passwords.
8. **Webhook verification**: Verify all provider webhook signatures before processing. Reject unsigned events.
9. **HTTPS everywhere**: All non-local environments use HTTPS. Never serve sensitive data over HTTP.
10. **Signed URLs for private files**: Private documents never served directly. Always through signed URLs after RBAC check.
11. **Audit logging**: Log every auth event, company decision, booking approval, payment/refund, document access, admin action.
12. **Tenant scoping**: Every company-scoped query derives companyId from the authenticated session — never from request params.
13. **No raw card data**: Payment forms redirect to provider hosted checkout. Never handle card numbers, CVV, or expiry.
14. **Secrets per environment**: Staging and production use different secrets. Never share webhook secrets across environments.

---

## Security Acceptance Criteria

The system passes security requirements when ALL of the following are true:

**Authentication & Authorization**
- [ ] All P0 protected endpoints have auth AND permission tests (not just "does it return 200")
- [ ] MFA enforced and tested for [privileged roles list]
- [ ] Cross-company access returns 403 — tested with explicit cross-tenant test cases

**Rate Limiting**
- [ ] Login endpoint returns 429 after [N] attempts per minute
- [ ] Password reset endpoint returns 429 after [N] attempts per minute
- [ ] Webhook endpoints return 429 under excessive calls
- [ ] Upload endpoint returns 429 after [N] uploads per window

**Payments & Finance**
- [ ] No raw card data exists anywhere — verified by request/response audit and DB check
- [ ] Payment state cannot change without verified webhook signature
- [ ] Duplicate webhook does not cause duplicate side effects

**Documents**
- [ ] Private documents accessible only through signed URLs after RBAC check
- [ ] Document URL signing secrets configured per environment
- [ ] Document access logged in audit table

**Infrastructure**
- [ ] No secrets or tokens in any log output — verified by log review
- [ ] No stack traces in production error responses
- [ ] Webhook signing secrets differ between staging and production
- [ ] CI includes dependency vulnerability scan (npm audit or equivalent)

---

## Security Test Cases

| ID | Test | Expected Result |
|---|---|---|
| TC-SEC-001 | Login with wrong password 6 times | 429 on the 6th attempt |
| TC-SEC-002 | Agency A accesses Agency B's booking by ID | 403 Forbidden |
| TC-SEC-003 | POST to webhook endpoint without signature header | 400 or 401 |
| TC-SEC-004 | POST to webhook endpoint with invalid signature | 400 |
| TC-SEC-005 | POST to payment checkout with cardNumber field | 400 validation error |
| TC-SEC-006 | GET private document URL directly (no signed token) | 403 |
| TC-SEC-007 | MFA disabled user attempts admin endpoint | 403 |
| TC-SEC-008 | Duplicate webhook event sent twice | Only one state change, idempotent |
| TC-SEC-009 | Unapproved company submits booking | 403 |
| TC-SEC-010 | User with staff role attempts admin action | 403 |
