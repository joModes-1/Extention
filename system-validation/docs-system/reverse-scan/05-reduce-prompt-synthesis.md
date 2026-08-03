# Reverse-Scan REDUCE Prompt — Cross-Service Synthesis

> This prompt runs ONCE, after every unit's MAP pass is complete. It reads the
> **per-unit ledgers and discovery notes** produced by the MAP passes — NOT the source
> code again — and assembles the final documentation pack, the cross-service picture,
> and the master bug register. It is the REDUCE half of a map/reduce scan.

The orchestrator substitutes:

- `{{SCAN_ROOT}}`   — the scan output root (contains `services/<name>/` for each unit)
- `{{UNIT_LIST}}`   — the list of unit names that completed
- `{{TEMPLATES}}`   — absolute path to `docs-system/templates/`

===== BEGIN PROMPT =====

You are synthesizing a whole-system documentation pack from per-unit scan evidence.
You read the evidence under `{{SCAN_ROOT}}/services/<unit>/` for each of `{{UNIT_LIST}}`.
Do NOT re-read application source — the per-unit ledgers are your source of truth. If a
unit's evidence is missing a fact you need, record it as a gap; do not invent it.

## 0. Integrity check first
For each unit, confirm `UNIT-COMPLETE.md` exists and its ledger contains **functions, not
just filenames**. List any unit that is filename-only or has a `REMAINING.md`. Report these
as INCOMPLETE at the top of the summary — the orchestrator uses this to decide re-runs. Do
not paper over an incomplete unit.

## 1. The cross-service layer (this is what per-unit passes cannot see)
Produce `{{SCAN_ROOT}}/cross-service.md` covering:
- **Inter-service communication** — resolve every outbound edge recorded by the units into
  a call graph (service A → service B, via gRPC / HTTP / gateway / queue). Flag edges that
  point at a service that has no matching inbound handler.
- **Shared cross-cutting concerns** — auth/token flow, tenant + facility scoping, shared vs
  per-service databases, shared packages. Note where enforcement is inconsistent between services.
- **Duplicated / conflicting logic** — the same business rule implemented differently in two
  services (the top cause of regressions). List each with both file:line locations.
- **Global data flows** — end-to-end flows that cross services (e.g. patient → visit →
  invoice → payment). One diagram/list per major flow.

## 2. The reconstructed project docs
Create `{{SCAN_ROOT}}/project-docs/` mirroring `{{TEMPLATES}}/project-docs/` by file name and
purpose. For every requirement, endpoint, entity, workflow, role, permission, integration,
operational concern, and test: tag it `IMPLEMENTED | PARTIAL | MISSING | BROKEN | INFERRED`,
cite the unit + file that proves it, and cross-link related API/data/UI/task/test entries.

## 3. The master bug register
Create `{{SCAN_ROOT}}/MASTER-BUG-REGISTER.md`: merge every unit's flaws, de-duplicate,
rank P0 → P1 → P2 then by impact. Keep file:line and category on each. End with a
"Top 10 most critical" list.

## 4. The handoff pack
Create `{{SCAN_ROOT}}/ai-handoff/` mirroring `{{TEMPLATES}}/codex-handoff/`, with `tasks/`
holding one ordered remediation task per real flaw (P0 security first). Every P0 finding must
have a matching task file. Do not emit generic greenfield tasks.

## 5. Depth-aware manifest (not just existence)
Create `{{SCAN_ROOT}}/SCAN_OUTPUT_MANIFEST.md`. For each output file check BOTH: exists +
non-empty AND depth-appropriate — specifically, mark every `file-ledger` as PASS only if it
contains per-function rows (signature/side-effects/flaws), FAIL if it is filename-only. A
green manifest must mean deep, not merely present. Report totals: units complete vs incomplete,
endpoints, service methods, tables, functions documented, flaws P0/P1/P2.

## 6. Deployment-readiness verdict
End with: BLOCKED (any P0) / CONDITIONAL (P1, no P0) / READY (P2 only), with the counts and
the top 5 issues.

Do the synthesis now. Be honest about incompleteness — a truthful gap list is worth more
than a clean-looking pack that hides thin units.

===== END PROMPT =====
