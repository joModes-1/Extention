# Codex Project Context — Villa Code (AI Validator)

> For an AI agent picking up work on this codebase.
> Evidence source: discovery phases 01–10. Scan date 2026-06-12.

---

## What This Project Is

**Villa Code** is an AI-powered code review VS Code extension targeting developers in East Africa and globally. Users install the extension, validate their code with `Ctrl+Shift+V`, and see inline diagnostics in the editor. The backend runs AI validation (Claude primary) against the submitted code and streams results back.

The product also includes:
- A Next.js admin dashboard (`villacode.site`) for user/billing management
- An Agenda.js-based async validation worker (3 instances on Render)
- A PesaPal payment integration for plan upgrades (East African payment processor)
- A forked Cline AI agent (`cline-main/`) used for autofix — currently broken

---

## Users and Their Roles

| Role | What They Do |
|------|-------------|
| `user` (default) | Developer using the VS Code extension to validate code |
| `admin` | Platform operator managing users, plans, analytics via dashboard |
| `enterprise` | High-volume user with unlimited quota |

Plans: `free` (100 validations/month), `pro`, `team`, `enterprise`. Credits are stored as raw tokens (1 display credit = 2000 tokens).

---

## Core Business Logic

### Validation Pipeline (what actually runs)

1. Extension sends code content to `POST /api/v1/validate/sync` (or stream/async)
2. API checks: authentication → device abuse → monthly quota → credit balance
3. API enqueues Agenda.js job to MongoDB
4. Worker picks up job, runs `Orchestrator.run()`
5. Orchestrator checks DiskCache (hash + validator version + rules hash)
6. On cache miss: runs AI validation via Claude/OpenRouter
7. **Note**: Only Claude validator is active. ESLint, TypeScript, tree-sitter validators are loaded but filtered by hardcoded allowlist in `validators/index.ts`
8. Results written to `validationresults` collection
9. Credits deducted atomically from `credits` collection
10. Extension receives issues and renders inline diagnostics

### Credit System (real, persisted)

- `CreditService` in `apps/api/src/services/CreditService.ts`
- Credits stored as raw token counts in MongoDB `credits` collection
- Deduction: atomic `findOneAndUpdate({ creditBalance: { $gte: cost } }, { $inc: { creditBalance: -cost } })`
- `deductActual()` can go negative — no floor guard (known P0 bug)
- Plan changes reset `totalUsed` to 0 — audit trail destroyed

### Payment Flow (PesaPal)

1. `POST /api/v1/plan/upgrade` → PesaPalService gets OAuth token → submits order → returns redirect URL
2. User pays on PesaPal hosted page
3. PesaPal calls `GET /api/v1/plan/ipn?orderTrackingId=...` — **no signature, no auth**
4. Handler re-queries PesaPal for status → if COMPLETED → upgrades user plan + credits
5. Dashboard polls `GET /api/v1/plan/verify/:orderTrackingId`

---

## Data Model Summary

| Collection | Purpose | Key Fields |
|-----------|---------|-----------|
| `users` | Accounts | email (unique), password (bcrypt), role, plan, status, apiKeyHashes |
| `validations` | Job records | userId, hash, status (queued→running→succeeded/failed), TTL only for cache-hits |
| `validationresults` | Individual issues | validationId, source, severity, type, range, suggestedFix |
| `credits` | Token balance | userId (unique), creditBalance (raw tokens), planType, validationsThisMonth |
| `pendingpayments` | Inflight payments | userId, orderTrackingId (unique), amount (float!), paidAt, TTL 24h |
| `modelproviders` | BYOK AI keys | userId, provider, apiKey (**plaintext — P0 bug**) |
| `feedbacks` | User ratings | userId, validationId, issueId, accepted |
| `devicefingerprints` | Abuse detection | userId, deviceId (SHA-256 hash), ipAddress, isBlocked |

All FK fields are stored as `String` (not `ObjectId`). No Mongoose `populate()` — all joins are manual.

---

## API Surface Summary

```
/api/v1/auth/          register, login, verify-email, refresh, me, profile, change-password, api-key
/api/v1/validate/      sync, async, stream, batch, scoped-sync, stream-session, stream-session-files, discover*
/api/v1/usage/         (current usage, history, stats, credits)
/api/v1/model-providers/  CRUD for BYOK AI keys
/api/v1/plan/          upgrade, ipn*, verify/:id, downgrade
/api/v1/admin/         stats, users, validations — admin only
/api/v1/autofix/       start, status, diff, accept, reject
/api/github-pr         GitHub webhook (conditional)
```
`*` = unauthenticated (P0 security vulnerabilities)

---

## External Dependencies

| Service | Purpose | Status |
|---------|---------|--------|
| MongoDB Atlas | Primary DB + Agenda job queue | Working |
| PesaPal | East African payments | Working (with security gaps) |
| OpenRouter / Anthropic | AI inference | Working |
| Nodemailer (SMTP) | Email | Partial (2 templates; missing password reset, welcome) |
| GitHub App | PR review webhooks | Working (conditional) |
| DiskCache | Validation result cache | Working (not shared across processes) |

---

## Current Codebase State

### Working
- Core validation (sync, async, stream) via Claude
- Auth flow (JWT, API keys, device binding)
- Credit check and deduction
- PesaPal payment initiation
- Admin dashboard (user management, stats)
- VS Code extension (validation, diagnostics, auth)

### Partial / Broken
- **Autofix**: End-to-end flow exists but 3 bugs cause file edits to revert immediately
- **Rate limiting**: Infrastructure exists, no routes apply it
- **Multi-validator ensemble**: Only Claude active; other plugins filtered out
- **Streaming**: Fake — character drip, not real SSE from AI
- **BillingService**: In-memory stub, data lost on restart
- **AnalyticsService**: In-memory, getTrendData always returns empty

### Stubs (never implemented)
- AI reasoning layer (`reasoner/`) always returns placeholder
- ChangeAnalyzer always returns `{ isMeaningful: true }`
- QuickFix providers exist in code but not registered in extension
- Password reset flow (no endpoints)
- Redis integration (removed, referenced in docs/comments)

---

## Key Architectural Decisions

1. **Agenda.js not BullMQ** — queue uses MongoDB, no Redis required
2. **DiskCache not Redis cache** — single-node filesystem cache; not shared between workers
3. **Worker imports API at runtime** — not self-contained; build API before running worker
4. **Cline fork for autofix** — embedded directory, not a package; built artifacts committed to git
5. **PesaPal for payments** — GET-type IPN (no signature); security relies on re-querying PesaPal
6. **Credits in raw tokens** — `creditBalance` is token count, not display credits (2000 tokens = 1 display credit)

---

## What NOT to Change Without Careful Consideration

1. **Credit deduction logic** (`CreditService.reserveAndDeduct`) — atomic MongoDB operation; any change risks double-billing
2. **JWT secret handling** — the production guard in `config/index.ts` (throws if `JWT_SECRET` unset in prod) must stay
3. **Cline fork files in `dist-autofix/`** — these are runtime build artifacts; changing without rebuilding breaks autofix
4. **Mongoose model field types** — changing FK fields from String to ObjectId requires a data migration for all existing documents
5. **`QUEUE_DRIVER=agenda`** — changing the queue driver affects both API (enqueue) and Worker (consume); both must be updated together

---

## Open Questions and Uncertainties

| Question | Why It Matters |
|---------|---------------|
| Does `villa_db` contain production data? | DB consolidation risk — `upgrade-plan.ts` searches both names |
| Is `cursor-villa-bridge/` active or dead? | Unclear purpose; not in workspace config |
| Which Render branch is actually deployed? | `render.yaml` deploys from branch `Dashboard`, not `main` |
| Are there real users in production? | Affects risk level of DB migration tasks |
| Is `apps/cli/` used by anyone? | Undocumented; may be a security surface |
| What is `NEXT_PUBLIC_API_KEY` used for in the dashboard? | Falls back to `'dashboard-key'` — P1 security issue |
