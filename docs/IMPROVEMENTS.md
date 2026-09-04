# Villa Code — Improvements Needed

> Working document. Everything here is grounded in observed behaviour from real scans
> (the Afya HMIS multi-service run, the `delivery` incremental tests, and the Villa Code
> self-scan), not speculation. Ordered by leverage: what most changes the product's
> trustworthiness and value.
>
> Last updated: 2026-08-08

---

## Status: what already works

Recorded so it isn't re-litigated. Verified on real runs:

- **Per-service deep documentation.** finance-service: 469 source files → 469 ledger
  files, each function with signature, inputs/outputs, side effects, DB tables, external
  calls, env vars, auth assumptions, errors, logs, covering tests, flaws.
- **Coverage holds at scale.** dialysis 100%, finance ~1:1, core ~85%+ (rough
  class-name match, which undercounts). Frontend stopped at 42% because the run was
  **cancelled deliberately** (it was documenting template/scaffold pages) — not a
  scanner failure.
- **Real bug discovery.** Tenant-isolation stubs returning `true`, superadmin check on
  unvalidated cross-service roles, unauthenticated payment webhook, double-billed
  credits, committed secrets.
- **Incremental MAP is correctly scoped.** On the `delivery` project, editing 1 file
  (commit `7e24368`, 11 lines changed in `DeliveryMap.js`) correctly re-scanned only
  that file's unit and wrote only 2 files in `services/` (the ledger entry +
  `UNIT-COMPLETE.md`). The change-detection and unit-scoping logic works.
- **Map/reduce architecture**: per-unit MAP with checkpoint/resume, single REDUCE
  synthesis, bounded concurrency pool.

### Fixed during this session
- Stale-reuse bug — runs trusted leftover `UNIT-COMPLETE.md` from an earlier scan and
  skipped re-scanning (old ledgers reported as fresh "complete").
- Per-microservice enumeration — `backend/` was one unit that finished after a single
  service and hid ~9 others behind a false "complete".
- Loop-until-complete + surgical resume (a unit now runs to 100% instead of stopping at
  the first checkpoint).
- `docs-system` now resolves from the **extension**, not the scanned workspace — so
  `/validate-full` works on any repo.
- Validate Project no longer silently truncates at 1000 files (warns; cap configurable
  via `aiValidator.workspaceScanLimit`).
- Chat no longer wipes when switching to Explorer (`retainContextWhenHidden`).
- Custom-file validation resolves pasted paths and reports the ones it couldn't find.
- Issue taxonomy added (`07-issue-taxonomy.md`) — categories now carry severity
  floors/ceilings so e.g. Dead Code can't be P0 and Authorization can't be P2; an
  advisory tier (Naming, Style, Readability, etc.) is off by default to cut noise.

---

## P0 — Blocks selling to someone who isn't you

### 1. REDUCE regenerates everything on every run instead of updating incrementally
**Status.** Fixed this session — REDUCE now has a full incremental mode. The orchestrator
passes the changed-unit list plus an `===== INCREMENTAL MODE =====` block (mirroring MAP's),
the REDUCE prompt merges the bug register in place (`[RESOLVED]` tags, stable `BUG-NNN` IDs,
recomputed counts), merges tasks (create-for-new, DONE-for-resolved, mandatory
`**Source**: <register ID>`), regenerates only the project-docs whose inputs changed per the
new `08-doc-dependency-map.md`, refreshes only the manifest's count rows, skips the deploy
verdict, and skips planning docs entirely. If a changed unit failed, REDUCE falls back to a
full rebuild. Before/after measurement on `delivery` (11-line commit): 36 files regenerated →
expected ≤3–5 files (register merge + at most 1–2 docs), REDUCE ~9–16 min → well under a
minute for a 2-line edit. **Not yet verified on a real run** — the manual verification on
`test-full-repo/delivery` still needs to confirm the numbers.

**Problem.** Incremental MAP works (see Status above), but **REDUCE always does a full
rebuild** regardless of how small the change was. Measured on `delivery`:

| Commit | Real change | MAP output | REDUCE output |
|---|---|---|---|
| 8-fix commit | 16 files (6 new tests) | 19 files (correctly scoped) | **34 files** — all 26 project-docs, all 9 handoff tasks, bug register, manifest, cross-service doc |
| `7e24368` | **1 file, 11 lines** | **2 files** (correctly scoped) | **36 files** — same full rebuild |

An 11-line change to a single React component cannot possibly affect
`09-database-design.md`, `17-devops-deployment-and-operations.md`,
`19-coding-standards.md`, or `26-production-readiness-runbook.md` — yet all of them (and
every other doc) were rewritten. Two direct consequences:
- **Cost**: the second (2-file) incremental run measured a *higher* OpenRouter spend
  ($0.22) than the original full first-time scan ($0.15), because REDUCE re-reads
  every unit's ledger to resynthesize everything from scratch every time.
- **Time**: on `delivery` (a 13-file toy project) REDUCE alone took ~9–16 minutes for a
  1–2 file change. On a multi-service project (HMIS: thousands of ledger files) the same
  full-rebuild-every-run behavior would make routine incremental use impractical —
  exactly the "narrow it down to well under 30k tokens for a 2-file edit" bar the product
  needs to hit and currently does not.

**Root cause.** REDUCE has no concept of "what changed since the last synthesis" — it is
handed the full unit list every time and told to rebuild the whole docs pack, bug
register, and handoff tasks from the ledgers, with no incremental mode of its own.

**Fix — make REDUCE incremental, mirroring what MAP already does:**
1. **Doc dependency map.** Each of the 26 project-docs declares which evidence/discovery
   sections it derives from (e.g. `09-database-design` ← database discovery only;
   `11-ui-ux-specification` ← frontend discovery only). Regenerate a doc **only if an
   input it depends on changed** this run; otherwise leave the file untouched.
2. **Ledger index instead of full ledger re-read.** Maintain a compact
   `LEDGER-INDEX.md`/JSON (one line per documented file/function) that REDUCE reads by
   default; pass it the **full ledger content only for units that changed** this run.
   This is the single biggest token-cost fix — REDUCE currently re-reads every ledger in
   the project on every run regardless of what changed.
3. **Merge the bug register, don't rebuild it.** Add newly-found flaws, mark
   previously-open flaws as resolved if their file was rescanned and the flaw is gone,
   leave everything else as-is.
4. **Don't regenerate existing handoff tasks.** Only emit a task for a finding that
   doesn't already have one; close/mark-done tasks whose finding disappeared.
5. **Skip `cross-service.md` for single-app projects** (see #2 below) and skip it
   entirely when no cross-service edges changed.
6. **Fast-path**: if MAP produced no new/changed findings and no doc's inputs changed,
   skip REDUCE's generation step entirely and only refresh the manifest + register
   timestamp.

**Where.** `system-validation/docs-system/reverse-scan/05-reduce-prompt-synthesis.md`
(the prompt has no incremental-mode section at all right now — compare to
`04-map-prompt-per-service.md`'s `RESUME MODE` block, which REDUCE needs an equivalent
of); `chatRunFullValidation` in `extensions/vscode/src/ui/SidebarViewProvider.ts` (the
REDUCE prompt is built with the full `{{UNIT_LIST}}` every run — it needs the
changed-unit list passed through, the same `incrementalByUnit` map MAP already receives).

**Why it matters.** This is the difference between incremental validation being
genuinely cheap (its whole purpose) and it silently costing as much as — or more than —
a full scan. Fixing MAP's scoping without fixing REDUCE's regeneration solved half the
problem and left the more expensive half untouched.

---

### 2. Prove completeness instead of trusting it
**Problem.** A unit writes `UNIT-COMPLETE.md` based on the agent's own judgement. It can
be wrong: `inpatient-service` declared complete while 3 real source files
(`StoreAdmissionRequestRequest.php`, `UpdateAdmissionRequestRequest.php`,
`UpdateDepositRequest.php`) were never documented. Those are request-validation classes —
security-relevant.

**Fix.** After a unit reports complete, the orchestrator runs a **deterministic
file-system diff**: enumerate real source files under the unit, compare against what the
ledger documents, and if genuine source files are missing, force another resume pass with
the actual missing list. Only then accept "complete".

**Why it matters.** Coverage is already good — this makes it *provable*. A customer who
sees "COMPLETE" on a partial scan never comes back.

**Where.** `chatRunFullValidation` / `runUnitToCompletion` in
`extensions/vscode/src/ui/SidebarViewProvider.ts`.

---

### 3. Don't scan template / scaffold / vendored code
**Problem.** The frontend run burned credits documenting framework template pages and
boilerplate that nobody wrote. Two costs: **wasted money** and **diluted findings**
(real issues buried under scaffold noise).

**Fix.** Classify each file before scanning:
- vendored / generated (`node_modules`, `vendor`, `dist`, `.nuxt`, `.next`, lock files) — already skipped
- **scaffold/template** — files unmodified since the framework generated them; detect via
  git history (never edited after initial commit), known template markers, or a hash
  match against the framework's starter files
- **product code** — everything else; this is what gets the deep pass

Report skipped counts explicitly ("312 template files skipped") so it's visible, not silent.

**Why it matters.** Directly reduces cost per scan and raises signal quality. It is also
the difference between the tool feeling *smart* and feeling *brute-force*.

---

### 4. Calibrate severity — auth/tenant/money are P0
**Problem.** The scan rated **"`userCanAccessTenant()` and `userCanAccessFacility()` are
TODO stubs that always return `true`"** as **P2**. In a hospital system that is a
cross-facility patient-data exposure — P0. Same for "no authorization on discharge /
billing / clinical notes endpoints", also under-rated. (A related instance in `delivery`:
an unused prop was rated P0 while a test-mode server-validation bypass was rated P2.)

**Status.** Partially addressed this session — `07-issue-taxonomy.md` now gives every
category a severity floor/ceiling (Authorization/Security/Privacy/Data Integrity floor
at P1, mandatory P0 escalation for stubbed/always-true access checks; Dead Code capped
at P2) and is wired into the MAP, REDUCE, and impact prompts. **Not yet verified on a
real run** — needs one scan to confirm the bounds actually change the output.

**Why it matters.** Severity is the product's judgement. Getting it wrong on the exact
domain you're selling into destroys credibility faster than missing the bug entirely.

---

## P1 — Completes the core promise ("new code won't break old code")

### 5. Reverse dependency map (the missing half of the docs)
**Problem.** Ledgers record **what each function calls** — "External calls" appears in
479 ledger files. They almost never record **what calls it**: "Called by" appears in 4.
Without the reverse direction you cannot answer "if I change X, what breaks?"

**Fix.** Build the inverted map in the REDUCE pass from data already captured, and write
it as a first-class artifact (`DEPENDENCY-MAP.md` or JSON): for each function/endpoint/
table → the list of dependents with `file:line`. Frameworks call code indirectly (routes,
events, DI, Eloquent), so include an entry-point allowlist to avoid false "unused".

**Where.** `system-validation/docs-system/reverse-scan/05-reduce-prompt-synthesis.md`.

---

### 6. Saved contracts + true regression comparison
**Problem.** `/guard` (new) diffs code via git and reasons about dependents, but there is
no **stored known-good contract** per function to compare against, so it re-derives the
old shape each time.

**Fix.** Persist each function's contract (params, return shape, thrown errors, side
effects, tables written) at baseline. On a change, diff new-vs-saved contract
mechanically, then hand only the *changed contracts* + their dependents to the impact
pass. Cheaper, more deterministic, less model judgement.

---

### 7. Generate regression tests for changed functions
**Problem.** Static analysis catches **structural** breaks (changed signature/return/
errors/side-effects, reappeared known bugs) — realistically 50–70% of "new code broke old
code". The remaining 30–50% are **behavioural** breaks where the shape looks identical and
the logic is quietly wrong. No static tool catches those.

**Fix.** For each changed function, generate a test that pins current expected behaviour,
and run the existing suite. This is the only mechanism that makes "it worked, it stays
working" actually true.

**Why it matters.** This is the original problem that motivated the product. Without it
the promise is partial — and the ledgers already show `Covering tests: NONE` on nearly
every function in HMIS, so the customer's baseline is zero.

---

### 8. Frontend flaw rules were missing entirely
**Problem.** `03-flaw-detection-rules.md` contained **no frontend rules** (verified by
grep: no rules for localStorage tokens, client-side-only permission checks, `NEXT_PUBLIC_*`
secrets, `v-html`/`innerHTML` sinks). So a frontend scan could be perfectly faithful and
still report **0 flaws** — not because the code was clean, but because no rule existed to
match against. This is exactly what happened: ~200 frontend functions, 0 flaws.

**Status.** Addressed via `07-issue-taxonomy.md`'s Tier 4 (Product Surface) categories
plus the general Security/Authorization categories, which now apply uniformly to
frontend findings. FE-specific pattern rules (localStorage token, client-only permission
check cross-referenced against the backend ledger, `NEXT_PUBLIC_*` secrets, `v-html`
sinks) are still worth adding explicitly to `03-flaw-detection-rules.md` for reliable
detection rather than relying on the taxonomy alone.

FE-002-equivalent (permission checked only client-side, no server guard) is the
important one for healthcare: "UI hides the button, API doesn't check" is a real
authorization bypass and is detectable by cross-referencing two facts already captured.

---

### 9. Dead code / unused function detection
**Problem.** The scan catches obvious no-ops when it happens to notice them
(`finalizeChargesheet` does nothing; discharge status update commented out; 6 placeholder
migrations) but there is no systematic rule set or call-graph analysis.

**Fix.** (a) Add dead-code rules (empty body, commented-out logic, empty catch,
unreachable branch, placeholder file). (b) Use the reverse map from #5 to flag functions
with **zero callers**, and **broken dependency chains** — "X is a no-op but Y depends on
its effect", which is exactly the `finalizeChargesheet` case.

---

## P2 — Correctness and polish

### 10. Flaw counts are self-tallied and drift
`inpatient-service` summary claimed 2 P1 / 8 P2, while the ledgers contained more
(≈4 distinct P1s plus repeats). Counts should be **computed from the ledger entries**, not
hand-written by the agent. The `MASTER-BUG-REGISTER` should be the single deduplicated
source of truth. (`07-issue-taxonomy.md` now also requires REDUCE to recompute counts
rather than trust per-unit tallies — not yet verified on a real run.)

### 11. Wallet metering is wired but unproven
`--json` cost capture → `extractCostUsd` → `POST /validation-wallet/deduct` → halt at $0
is implemented, but has not been observed draining a real balance end-to-end. Confirmed
so far: the balance display and gate work (seeded $8 balance correctly gated
`/validate-full`). Still needs: confirmation that a real scan's deduction actually
matches OpenRouter's reported spend, and that the scan halts at $0.

### 12. Pass cap on very large units
`MAX_UNIT_PASSES = 15` at roughly 40–60 files/pass covers ~600–900 files per unit. The
HMIS frontend is ~1277 files, so it would cap out before completing. Either raise the cap
or **sub-chunk oversized units** (split a >150-file unit by feature module) so each piece
finishes and they run in parallel. Sub-chunking is better: it also improves wall-clock.

### 13. Single-app projects are forced into the multi-service shape
**Problem.** Observed on `delivery` (a plain single-app React project): the enumerator
named the one unit `src` and filed it under `services/src/`, and REDUCE generated
`cross-service.md` for a project that has no services. Root-level files with no owning
unit (`public/index.html`, `manifest.json`, `package.json`, `netlify.toml`) were never
documented at all — they fell outside any unit.

**Fix.** Detect project shape before enumerating: a `services|apps|packages` container
present → multi-service (current behavior); no such container → **single-app mode**,
one unit for the whole project organized by folder, output under `project/` not
`services/<name>/`, no `cross-service.md`, and root-level config files documented within
that one unit instead of being orphaned.

### 14. Team accounts — dashboard UI missing
Backend is complete (`/api/v1/team`: create, invite, preview, accept, remove, leave,
delete, revoke; invite emails; auto-provision on payment; TEAM now listed in
`PUBLIC_PLANS` at $8/mo). There is **no dashboard page** yet, and invite emails link to
`${DASHBOARD_URL}/team/accept?token=…` which does not exist. Until that page ships,
invitations can only be accepted via the API.

### 15. Autofix model is too weak
The scan flagged the autofix engine using `deepseek-v4-flash` for SEARCH/REPLACE edits as
a P0 — "file corruption or no-edit timeouts, confirmed in prior test runs where the wrong
lines were replaced". Autofix should use a stronger model than the cheapest available.

---

## Product / commercial

### 16. Positioning
"AI code review" is a crowded market (CodeRabbit, Greptile, Graphite, Snyk, Sonar, plus
GitHub and Cursor shipping it natively). The differentiated capability here is
**deep documentation + regression guarding of undocumented legacy systems** — reverse
engineering a 10-service codebase into per-function docs, a cross-service map, a bug
register, and remediation tasks. That is a consulting-grade job, and almost nobody else
does it in one pass. Lead with that, not with "we review your PRs".

### 17. Pricing
$8/month reads as unserious in B2B, and undersells the deep scan. Two shapes worth
considering:
- **Per-seat subscription** for ongoing review + `/guard` — in the $20–30/seat range,
  comparable to peer dev tools.
- **The deep audit priced as the consulting replacement it is** — a full documented,
  bug-registered system audit is worth hundreds to thousands, not $8.

The validation wallet (real OpenRouter cost × 2 markup) is a sound usage-billing model;
the $8 per-transaction cap is the part that is too small for a company. This is made more
urgent by #1 above — until REDUCE is incremental, the wallet drains faster on repeated
small edits than the pricing model assumes.

---

## Suggested order

1. **#1 fix REDUCE regeneration** — the single biggest cost/time problem right now;
   incremental validation is not actually cheap until this is fixed
2. **#2 verified completeness** — makes the existing (good) coverage provable
3. **#3 skip template code** — cuts cost and noise further
4. **#4 confirm severity calibration** on a real run (already wired, unverified)
5. **#5 + #6 reverse map + contracts** — completes `/guard`
6. **#8 frontend pattern rules** — sharpens frontend findings beyond the taxonomy alone
7. **#7 test generation** — closes the last gap in the core promise
8. **#13 single-app shape detection**, then **#14 team UI**, then pricing/positioning
   (#16, #17)

Items 1–4 are small-to-medium and high-leverage — #1 in particular determines whether
"incremental validation" is a real cost saving or a false promise. Items 5–7 are the ones
that turn "finds bugs" into "knows when your new code broke your old code", which is the
product's real differentiator.
