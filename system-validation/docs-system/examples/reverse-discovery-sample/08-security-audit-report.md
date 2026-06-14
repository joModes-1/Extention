# Security Audit Report — [PROJECT NAME]

> **Filled by**: Phase 8 of the reverse scan
> **Source**: All source files, grep searches, config files
> **Purpose**: Every security vulnerability found, ranked by severity, with fixes

---

## Security Posture Summary

| Category | Status | P0 Findings | P1 Findings |
|---|---|---|---|
| Authentication | 🔴 CRITICAL / 🟡 PARTIAL / 🟢 OK | | |
| Authorization / RBAC | 🔴 / 🟡 / 🟢 | | |
| Multi-tenant isolation | 🔴 / 🟡 / 🟢 | | |
| Webhook security | 🔴 / 🟡 / 🟢 | | |
| Payment security | 🔴 / 🟡 / 🟢 | | |
| File / document security | 🔴 / 🟡 / 🟢 | | |
| Rate limiting | 🔴 / 🟡 / 🟢 | | |
| Secrets management | 🔴 / 🟡 / 🟢 | | |
| Logging hygiene | 🔴 / 🟡 / 🟢 | | |
| Security headers | 🔴 / 🟡 / 🟢 | | |

**Overall deployment readiness**: 🔴 BLOCKED / 🟡 CONDITIONAL / 🟢 READY

---

## Search Results

### Hardcoded Secrets Search
```bash
# Command run:
grep -rn "sk_live\|apiKey\s*=\s*['\"]" --include="*.ts" apps/
```
Results: [NONE FOUND / list matches with file:line]

### Sensitive Data in Logs
```bash
grep -rn "console\.log\|logger\." --include="*.ts" apps/ | grep -i "password\|token\|secret"
```
Results: [NONE FOUND / list matches]

### Raw SQL with User Input
```bash
grep -rn "\$queryRaw\|\$executeRaw" --include="*.ts" apps/backend/
```
Results: [NONE FOUND / list with file:line and whether input is sanitized]

### Controllers Without Auth Guards
```bash
grep -rL "@UseGuards" apps/backend/src --include="*.controller.ts"
```
Results: [NONE / list files]

### CompanyId from Request (Not Session)
```bash
grep -rn "companyId.*req\.body\|companyId.*req\.params" --include="*.ts" apps/
```
Results: [NONE FOUND / list matches — all are P0]

### TODO/FIXME Security Comments
```bash
grep -rn "TODO\|FIXME\|HACK" --include="*.ts" apps/ | grep -iv "spec\|test"
```
Results: [list]

### Public Decorators (@Public / @SkipThrottle)
```bash
grep -rn "@Public\|@SkipThrottle\|skipAuth" --include="*.ts" apps/backend/src
```
Results: [list — review each for legitimacy]

---

## P0 Findings (Fix Before Any Production Deploy)

### P0-001 — [Short Title]
**Rule**: [SEC-001 / DATA-002 / etc.]
**File**: `[path/to/file.ts:line_number]`
**Category**: [Security / Data Integrity / etc.]
**Finding**: [Specific description of what is wrong]
**Impact**: [What can be exploited or what goes wrong]
**Fix**:
```typescript
// Current (wrong):
[current code]

// Fix:
[corrected code]
```

### P0-002 — [Short Title]
...

---

## P1 Findings (Fix Before Next Release)

### P1-001 — [Short Title]
**Rule**: [rule ID]
**File**: `[file:line]`
**Finding**: [What is wrong]
**Impact**: [Risk if not fixed]
**Fix**: [Specific steps to fix]

---

## P2 Findings (Schedule as Technical Debt)

### P2-001 — [Short Title]
**Rule**: [rule ID]
**File**: `[file:line]`
**Finding**: [What is suboptimal]
**Fix**: [Suggested improvement]

---

## Security Controls Inventory

| Control | Expected | Implemented | Notes |
|---|---|---|---|
| Password hashing | bcrypt ≥ 12 | [algorithm found] | ⚠️ if weak |
| JWT/token verification | On every request | [where it happens] | |
| Session token expiry | < 24h access, < 30d refresh | [actual values] | |
| CORS | Restricted origins | [actual config] | ⚠️ if wildcard |
| Helmet (security headers) | Yes | [Yes/No/Partial] | |
| CSP | Defined | [Yes/No] | |
| Rate limiting | Auth + payment + upload | [what's covered] | |
| Webhook signature | All providers | [covered/missing] | |
| Signed URLs | Private files only | [implemented?] | |
| Audit logging | All sensitive actions | [what's covered/missing] | |
| MFA | Privileged roles | [enforced where?] | |
| Input validation | All endpoints | [% coverage] | |
| Error sanitization | No stack traces in prod | [Yes/No] | |
| Dependency scanning | In CI | [Yes/No] | |

---

## Endpoints Without Rate Limiting

> Every endpoint in this list is a potential abuse vector

| Endpoint | Why It Needs Rate Limiting | Suggested Limit |
|---|---|---|
| [METHOD /path] | [reason] | [N requests per M seconds per IP/user] |

---

## Audit Log Coverage

> Sensitive actions that should be audited vs what actually writes to audit_logs

| Action | Should Be Audited | Is Audited | Missing At |
|---|---|---|---|
| Login / login failure | YES | [YES/NO] | [file:line if missing] |
| Company approval | YES | [YES/NO] | |
| Booking state change | YES | [YES/NO] | |
| Payment/refund | YES | [YES/NO] | |
| Document access | YES | [YES/NO] | |
| Admin settings change | YES | [YES/NO] | |
| User role change | YES | [YES/NO] | |
