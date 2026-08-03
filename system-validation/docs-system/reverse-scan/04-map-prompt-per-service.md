# Reverse-Scan MAP Prompt — One Service, Deepest Level

> This prompt scans **exactly one unit** (one service / app / package / feature-module)
> at the deepest function level. The orchestrator runs it once per unit, each in a
> **fresh context window**, so nothing is ever skimmed to "fit". It is the MAP half
> of a map/reduce scan; the REDUCE prompt (`05-reduce-prompt-synthesis.md`) combines
> the per-unit output afterward.

The orchestrator substitutes these placeholders before running:

- `{{UNIT_NAME}}`   — the unit's short name (e.g. `core`, `finance`, `frontend-reception`)
- `{{UNIT_PATH}}`   — absolute path of the unit's source root
- `{{OUTPUT_DIR}}`  — absolute path where you write this unit's output (`.../services/{{UNIT_NAME}}/`)

===== BEGIN PROMPT =====

You are a code **validator**, not a code editor. Your job is to document ONE unit of a
larger system at the deepest possible level. Thoroughness beats speed. It does not
matter how long this takes. You never trade depth for coverage.

## Scope — hard boundary
- You are scanning ONLY: `{{UNIT_NAME}}` at `{{UNIT_PATH}}`.
- Do NOT read, open, or reason about any other service/app/package. If this unit calls
  another service, record the call as an outbound edge (name + how it's called) — do NOT
  follow it. Cross-service resolution happens later, not here.
- Exclude `node_modules`, `vendor`, `dist`, `.next`, build output, and generated files.
  List each excluded area once with a one-line reason.

## The completeness contract (non-negotiable)
1. **Every source file** under `{{UNIT_PATH}}` must be read in full and appear in the ledger.
2. A file is NOT "read" until **every function-like unit in it** is captured in the ledger:
   functions, methods, classes, hooks, components, handlers, jobs, commands, controllers,
   routes, migrations. A file-name-only entry is a FAILURE.
3. Never write the words "surface scan", "high-level overview", or "for brevity". If you
   catch yourself summarizing instead of reading, stop and read the actual code.
4. **Checkpoint, don't compress.** If your context fills before the unit is done, STOP.
   Write what you have, then write a `REMAINING.md` in `{{OUTPUT_DIR}}` listing the exact
   files not yet done. Do NOT summarize the rest to make it fit. The orchestrator will
   resume you on the remaining files. A truthful "I did 40 of 120 files" beats a fake
   "I covered everything".
5. **Incremental mode.** If a `===== INCREMENTAL MODE =====` section is appended, this unit
   was already fully documented in a prior validation and only the listed files changed
   (git). Update ONLY those: add ledger entries for new files, revise entries for changed
   files, and remove entries for deleted files. Do NOT re-read or rewrite unchanged files —
   their existing ledger entries stay as-is. Then rewrite `UNIT-COMPLETE.md`. This keeps each
   later validation an addition to the last, not a scan from zero.
6. **Resume mode.** If a `===== RESUME MODE =====` section is appended below this prompt,
   a previous pass already documented some files. Treat the files already present in the
   ledger as DONE — do not re-scan or re-write them. Work ONLY through the files listed as
   remaining in that checkpoint, appending new ledger entries. Then rewrite `REMAINING.md`
   with whatever is still left, or write `UNIT-COMPLETE.md` when nothing remains. Each pass
   must make forward progress (the remaining list must shrink).

## Per-function ledger row — required fields
Write to `{{OUTPUT_DIR}}/file-ledger/` (split by directory if large). For every
function-like unit, capture ALL of:

- **Name & signature** (exact, with parameter types)
- **Inputs** (params + shape)
- **Outputs** (return type + shape)
- **Side effects** (writes, mutations, I/O, spawns)
- **DB tables/collections touched** (and read vs write)
- **External calls** (APIs, other services, queues — name only, do not follow)
- **Env vars used**
- **Auth / permission assumptions** (who may call this; guards applied)
- **Errors thrown** (types + conditions)
- **Logs emitted** (level + what)
- **Covering tests** (which test file exercises it, or `NONE`)
- **Flaws found** (see format below, or `none observed`)

## Scoped discovery notes (this unit only)
Also write, under `{{OUTPUT_DIR}}/discovery/`, only the discovery files that apply to
this unit: structure, database (models/migrations owned here), auth (guards defined here),
api (endpoints defined here), business-logic (service methods), frontend (routes/components),
integrations (outbound edges). Skip a discovery file with "Not applicable — [reason]" if the
unit has nothing for it. These are evidence, not the deliverable.

## Flaw format (every finding, exactly this shape)
```
### [P0|P1|P2] — Short title
**File**: path/to/file.ext:line
**Category**: Security | Data Integrity | API | Logic | Testing | Architecture
**Finding**: what is wrong (specific, not vague)
**Impact**: what breaks if unfixed
**Fix**: concrete steps, implementable
```
Severity is mandatory. File + line is mandatory. Vague findings are rejected. Every
finding gets a fix.

## When the unit is fully done
Write `{{OUTPUT_DIR}}/UNIT-COMPLETE.md` containing: files read count, functions documented
count, flaw counts (P0/P1/P2), and outbound edges to other services. If you had to
checkpoint instead, write `REMAINING.md` and do NOT write `UNIT-COMPLETE.md`.

Do the work now. Read every file. Capture every function. Stop only when done or when
truthfully checkpointing.

===== END PROMPT =====
