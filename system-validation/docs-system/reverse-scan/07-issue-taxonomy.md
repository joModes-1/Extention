# Issue Taxonomy — Categories, Severity Bounds, and Noise Control

> Every finding Villa reports MUST carry exactly one `Category` from this file.
> The category is not cosmetic: it sets a **severity floor and ceiling**, which is
> what stops the two failure modes seen in real scans —
> a harmless unused prop reported as **P0**, and an authorization bypass reported as **P2**.
>
> Used by: `04-map-prompt-per-service.md` (per-file findings),
> `05-reduce-prompt-synthesis.md` (master bug register),
> `06-impact-prompt.md` (regression findings).
>
> The numbered rules in `03-flaw-detection-rules.md` (SEC-001…, DATA-001…) still apply —
> this file governs **classification and severity bounds** for everything, including
> findings that no numbered rule covers.

---

## How to use

1. Identify the concrete defect (a fact in the code, not an opinion).
2. Assign **one** category from the tables below — the most specific one that fits.
3. Take the severity from the rule that matched, then **clamp it** to the category's
   `Min`/`Max`. A finding can never exceed its category's ceiling or fall below its floor.
4. If a finding's only possible category is in **Tier 6 (off by default)**, do not report it
   unless `INCLUDE_ADVISORY=true` was requested.

Severity meanings: **P0** production blocker · **P1** fix before release · **P2** scheduled work.

---

## Tier 1 — Correctness, Security & Data  *(always on — highest value)*

| Category | Covers | Min | Max |
|---|---|---|---|
| **Bug** | Incorrect behavior, broken logic, wrong output | P2 | P0 |
| **Security** | Injection, XSS, CSRF, secrets exposure, insecure defaults | **P1** | P0 |
| **Authentication** | Login, session, token issues | **P1** | P0 |
| **Authorization** | Permission/role issues, missing or stubbed access checks, tenant scoping | **P1** | P0 |
| **Privacy** | Exposure of personal/sensitive data (PII/PHI) | **P1** | P0 |
| **Compliance** | GDPR, HIPAA, PCI violations | **P1** | P0 |
| **Data Integrity** | Wrong DB updates, inconsistent state, money as float | **P1** | P0 |
| **Validation** | Missing input validation, unchecked assumptions, mass assignment | P2 | P0 |
| **Business Logic** | Behavior doesn't match the business rule | P2 | P0 |
| **Error Handling** | Missing try/catch, unhandled promise, swallowed exception | P2 | P1 |
| **Concurrency** | Race conditions, deadlocks, TOCTOU, thread safety | P2 | P0 |
| **Async** | Missing `await`, promise misuse, callback errors | P2 | P1 |
| **Null Safety** | Null/undefined dereference risk | P2 | P1 |
| **Type Safety** | Wrong types, unsafe casts, nullable misuse | P2 | P1 |
| **State Management** | Incorrect/stale state updates | P2 | P1 |

**Mandatory escalations (these are P0, no exceptions):**
- An access/permission/tenant/facility check that is **stubbed, commented out, or always returns true**
- A write endpoint touching **clinical, billing, or identity** data with **no authorization**
- A **client-side-only** permission check whose API has no server-side guard
- Secrets committed to the repository
- Authentication that can be **bypassed** by any authenticated user acting as another

---

## Tier 2 — Reliability, Performance & Resources  *(always on)*

| Category | Covers | Min | Max |
|---|---|---|---|
| **Performance** | Slow algorithms, N+1 queries, unnecessary re-renders | P2 | P1 |
| **Memory** | Leaks, unreleased listeners, excessive allocation | P2 | P1 |
| **Resource Management** | File handles, sockets, DB connections not closed | P2 | P1 |
| **Scalability** | Won't hold up under load | P2 | P1 |
| **Reliability** | Retries, resilience, timeout handling | P2 | P1 |
| **Networking** | Timeouts, retries, connection management | P2 | P1 |
| **Caching** | Cache invalidation, stale data | P2 | P1 |
| **Database** | Inefficient queries, missing indexes, transaction problems | P2 | P1 |
| **API** | Incorrect usage, REST violations, versioning breaks | P2 | P1 |
| **Serialization** | JSON encode/decode problems | P2 | P1 |
| **File System** | Path handling, permissions, cleanup | P2 | P1 |

---

## Tier 3 — Operations & Delivery  *(always on)*

| Category | Covers | Min | Max |
|---|---|---|---|
| **Configuration** | Bad config, missing env vars, wrong defaults | P2 | P0 |
| **Deployment** | Docker, CI/CD, production config problems | P2 | P1 |
| **Dependency** | Outdated or vulnerable packages | P2 | P0 |
| **Build System** | Compilation, bundling, tree-shaking issues | P2 | P1 |
| **Logging** | Missing logs, excessive logs, **sensitive data in logs** | P2 | P0 |
| **Monitoring** | Missing metrics or health checks | P2 | P2 |
| **Observability** | Tracing/log/metric gaps | P2 | P2 |
| **Data Migration** | Schema migration defects (no-op, wrong table, destructive) | P2 | P0 |
| **Migration Risk** | Upgrade/compatibility risk | P2 | P1 |
| **Versioning** | SemVer or API version breaks | P2 | P1 |

*(Sensitive data in logs is Privacy — escalate to P0 via Tier 1.)*

---

## Tier 4 — Product Surface  *(always on)*

| Category | Covers | Min | Max |
|---|---|---|---|
| **UI/UX** | Layout bugs, broken/confusing interfaces | P2 | P1 |
| **Accessibility** | Missing ARIA, keyboard nav, contrast | P2 | P1 |
| **Compatibility** | Browser/device/OS issues | P2 | P1 |
| **Framework** | React/Vue/Angular hook, lifecycle, re-render misuse | P2 | P1 |
| **Internationalization** | Hardcoded strings, locale handling | P2 | P2 |
| **Localization** | Translation/mapping errors (e.g. Arabic keyed as `ro`) | P2 | P2 |

---

## Tier 5 — Structure  *(always on, but capped low)*

| Category | Covers | Min | Max |
|---|---|---|---|
| **Architecture** | Tight coupling, circular deps, layering violations | P2 | P1 |
| **Dead Code** | Unreachable code, unused vars/functions/props, no-op bodies, placeholder files | P2 | **P2** |
| **Deprecated** | Deprecated APIs/libraries in use | P2 | P1 |
| **Testing** | Missing tests, weak coverage, flaky tests | P2 | P1 |

> **Dead Code is capped at P2 by design.** An unused prop or unreachable branch is never a
> production blocker. If dead code causes a *functional* break — e.g. a no-op function that
> a caller depends on (`finalizeChargesheet` does nothing but discharge relies on it) —
> report it as **Bug** or **Business Logic**, not Dead Code, and let it escalate properly.

---

## Tier 6 — Advisory / Subjective  *(OFF by default — the noise tier)*

Not reported unless explicitly requested (`INCLUDE_ADVISORY=true`). These are opinion-shaped,
vary by team, and drown real findings.

| Category | Covers | Max if enabled |
|---|---|---|
| **Code Quality** | Duplicate code, long methods, smells | P2 |
| **Maintainability** | Hard to modify, weak separation of concerns | P2 |
| **Readability** | Confusing structure, unnecessary complexity | P2 |
| **Naming** | Poor variable/function/class names | P2 |
| **Style** | Formatting, linting, conventions | P2 |
| **Documentation** | Missing/outdated comments or API docs | P2 |
| **Refactoring Opportunity** | Can be simplified without behavior change | P2 |
| **Best Practice** | Doesn't follow framework/language idiom | P2 |

**Why these are off:** linters already cover Style/Naming; the rest are preference. A review
that reports 200 naming opinions alongside 3 auth bypasses has buried the auth bypasses.

---

## Output format (unchanged, with Category now mandatory)

```
### [P0|P1|P2] — <short title>
**File**: path/to/file.ext:line
**Category**: <exactly one category from Tier 1–5 above>
**Finding**: <what is wrong — specific, not vague>
**Impact**: <what breaks if unfixed>
**Fix**: <concrete, implementable steps>
```

## Reporting rules

1. **One category per finding.** Pick the most specific; don't stack.
2. **Clamp severity** to the category's Min/Max. State the category before deciding severity —
   this is what prevents Dead Code reaching P0 and Authorization sinking to P2.
3. **Don't split one defect** into several categories to inflate counts.
4. **Never report a Tier 6 category** unless advisory mode was requested.
5. In the master register, **group by category** and show a per-category count table
   alongside the P0/P1/P2 totals, so a reader can see the shape of the debt at a glance.
6. If a finding genuinely fits no Tier 1–5 category, use **Bug** and say why in Finding.
