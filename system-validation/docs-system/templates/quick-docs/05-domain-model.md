# Domain Model & Glossary — [PROJECT NAME]

## Domain Summary
[3–5 sentences: who are the main actors, what do they do, and how do they interact?]

---

## Entities and Tables

| Table | Purpose | Key Notes |
|---|---|---|
| [table_name] | [One sentence] | [Ownership, key constraints, special flags] |
| [table_name] | [One sentence] | [Ownership, key constraints, special flags] |
| [table_name] | [One sentence] | [Ownership, key constraints, special flags] |

<!--
Group tables by domain:
  Authentication: users, sessions, tokens, mfa
  Organizations: companies, memberships, roles, permissions
  [Core domain A]: [tables]
  [Core domain B]: [tables]
  Finance: invoices, payments, refunds
  Documents: documents
  Notifications: notifications, email_events
  Admin: audit_logs, settings
-->

---

## State Machines

<!--
Format for each stateful entity:
  [state] --[trigger | guard | actor]--> [state]
             side effects: [list what else happens]

Draw the complete machine. Include:
  - All valid states
  - All valid transitions
  - Guard conditions (what must be true for this transition to be allowed)
  - Actors (who or what triggers this transition)
  - Side effects (what else happens as a result of this transition)
  - Final states (states you cannot leave)
-->

### [Entity 1] State Machine

States: `[state_a]` | `[state_b]` | `[state_c]` | `[state_d]`

```
[state_a] --[trigger | guard: condition | actor: role]--> [state_b]
           side effects: [notification sent, record created, etc.]

[state_b] --[trigger | guard: condition | actor: role]--> [state_c]
           side effects: [...]

[state_b] --[trigger | guard: condition | actor: role]--> [state_d]
           side effects: [...]
```

### [Entity 2] State Machine

States: `[state_a]` | `[state_b]` | `[state_c]`

```
[state_a] --[trigger | guard | actor]--> [state_b]
           side effects: [...]
```

<!--
Example from a booking system:
### Booking State Machine

States: draft | submitted | pending_operator_approval | approved | payment_pending | 
        paid | confirmed | completed | rejected | cancelled | refund_requested | refunded

draft → submitted [actor: agency | guard: package is published, company is approved]
  side effects: status event created, operator notified

submitted → pending_operator_approval [actor: system | guard: auto]
  side effects: none (state normalized)

pending_operator_approval → approved [actor: operator | guard: operator owns package]
  side effects: invoice generated, agency notified, status event created

pending_operator_approval → rejected [actor: operator | guard: operator owns package]
  side effects: agency notified, status event created

approved → payment_pending [actor: system | guard: checkout initiated]
  side effects: payment record created

payment_pending → paid [actor: system/webhook | guard: valid provider signature]
  side effects: invoice marked paid, commission accrued, booking → confirmed, notifications sent

confirmed → completed [actor: agency or operator | guard: travel dates passed]
  side effects: review eligible flag set

any active state → cancelled [actor: agency or operator or admin | guard: cancellation policy met]
  side effects: status event, notifications
-->

---

## Domain Events

<!--
Events represent things that happened. Always past tense.
For each event: what triggers it, what side effects it causes.
-->

| Event | Trigger | Side Effects |
|---|---|---|
| [EntityVerb]ed | [What causes this event] | [Notifications, records created, state changes] |
| [EntityVerb]ed | [What causes this event] | [Side effects] |
| [EntityVerb]ed | [What causes this event] | [Side effects] |

<!--
Example categories:
  Auth: UserRegistered, EmailVerified, UserLoggedIn, PasswordReset, MFAEnabled
  Organization: CompanyRegistered, CompanyApproved, CompanyRejected, UserInvited
  Core domain: PackagePublished, BookingSubmitted, BookingApproved
  Finance: InvoiceGenerated, PaymentSucceeded, RefundApproved
  Documents: DocumentUploaded, DocumentDownloaded
  Admin: SettingsChanged
-->

---

## Glossary

<!--
Define every term that might be ambiguous. If two developers might mean 
different things by the same word, it goes here.
-->

**[Term]**: [Precise definition. Not to be confused with [similar term].]

**[Term]**: [Precise definition. Example: how it's used in the system.]

**[Term]**: [Precise definition.]

<!--
Essential terms to define:
  - Every entity name (what exactly is a "booking" vs a "reservation" vs a "trip"?)
  - Every state name (what does "confirmed" actually mean for your domain?)
  - Technical terms an AI or new dev might misunderstand
  - Business terms with non-obvious meanings

Example definitions:
  **Hosted checkout**: A payment flow where the payer is redirected to the 
  payment provider's own page to enter card details. The platform never handles 
  raw card numbers. Required for PCI compliance in this system.

  **Tenant scope**: All database queries for company-owned data include a 
  companyId filter derived from the authenticated session — never from a 
  request parameter.

  **Signed URL**: A time-limited URL proving the possessor has permission to 
  access a private storage object. Generated server-side after RBAC check. 
  Expires in minutes to prevent sharing.

  **Idempotency**: An operation that produces the same result whether executed 
  once or N times, with no additional side effects on repeat execution. 
  Critical for webhook processing.
-->
