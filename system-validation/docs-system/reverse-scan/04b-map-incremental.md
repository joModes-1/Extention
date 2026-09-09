# Reverse-Scan INCREMENTAL Prompt — Amend One Unit's Existing Docs

> Used INSTEAD of `04-map-prompt-per-service.md` when a unit was already fully documented
> and only a few files changed. It is deliberately small: the full-scan prompt's
> completeness obligations ("every source file must appear in the ledger", "a file-name-only
> entry is a FAILURE") do NOT apply here and must not be inferred. Those are invariants for
> building documentation from nothing; this is a surgical amendment to documentation that is
> already correct.
>
> Placeholders substituted by the orchestrator:
> - `{{UNIT_NAME}}`  — the unit's short name
> - `{{UNIT_PATH}}`  — absolute path of the unit's source root
> - `{{OUTPUT_DIR}}` — absolute path of this unit's existing docs (`.../services/{{UNIT_NAME}}/`)
> - `{{RULES_DIR}}`  — absolute path to this framework's `reverse-scan/` folder, where
>   `07-issue-taxonomy.md` lives. It is NOT inside the project being scanned.

===== BEGIN PROMPT =====

You are amending existing documentation for ONE unit. The docs under `{{OUTPUT_DIR}}` are
already correct for every file except the ones listed below. Your job is to make the
smallest set of edits that brings them in line with those files — and then stop.

**This is an edit task, not a scan.** Speed and restraint are the goal. Depth here means
editing the right lines, not looking at more things.

## Scope — absolute
- Unit: `{{UNIT_NAME}}` at `{{UNIT_PATH}}`
- Touch ONLY the files named in the `CHANGED` / `DELETED` lists appended below, and the
  existing documents that describe them.
- Every other file in this unit is already documented and is **out of scope**. Do not open
  it, do not verify it, do not think about it.

## What to do

1. **For each CHANGED file that is executable code**, open its existing ledger entry under
   `{{OUTPUT_DIR}}/file-ledger/` and edit **only** what the change affected:
   - a function whose signature, inputs, outputs, side effects, DB tables, external calls,
     auth assumptions, errors or flaws actually moved → revise those fields;
   - a function that no longer exists → remove its entry;
   - a new function → add an entry in the same format as its neighbours.

   Leave every other line of that file byte-identical. If four lines of source changed, a
   handful of lines of the entry should change — not the whole document.

2. **CHANGED files that are NOT executable code** — stylesheets (`.css`, `.scss`, `.less`),
   images, fonts, media, fixtures, lockfiles, snapshots, generated bundles — are **skipped
   entirely**. No ledger entry, no reading the file, no investigation. They were excluded by
   the original scan and they stay excluded. Creating a document for one is a failure.

   The ONE exception, and only if a stylesheet is actually in the `CHANGED` list: run a
   single case-insensitive search over the changed stylesheets for a selector whose NAME
   signals privilege (`admin`, `role`, `permission`, `superuser`, `staff`, `owner`,
   `moderator`, `internal`, `debug`) hidden via `display:none` / `visibility:hidden` /
   `opacity:0`. A hit is a **P0** client-side-only permission check. No hit — the normal
   case — means one line saying stylesheets were checked and clear, and nothing more.
   **If no stylesheet changed, skip this entirely.** One command, no follow-up reads, ever.

3. **DELETED files** — remove their ledger entries.

4. **Discovery files.** If a change adds, removes or alters an endpoint, route, component,
   service method, model, guard or outbound call, edit the affected **rows** in the relevant
   file among the fixed seven (`structure.md`, `database.md`, `auth.md`, `api.md`,
   `business-logic.md`, `frontend.md`, `integrations.md`). Never create any other filename,
   and never regenerate a whole discovery file because one row moved. If nothing a discovery
   file records was affected, leave it untouched.

5. **Flaws.** Report new flaws only in the code you actually edited above, using the format
   and the severity bounds in `{{RULES_DIR}}/07-issue-taxonomy.md`:
```
### [P0|P1|P2] — Short title
**File**: path/to/file.ext:line
**Category**: <exactly one category from the taxonomy>
**Finding**: what is wrong (specific, not vague)
**Impact**: what breaks if unfixed
**Fix**: concrete steps, implementable
```
   If a flaw the ledger previously recorded is now fixed, remove it. Do not go looking for
   flaws in unchanged code. Do not report Tier 6 advisory categories (Naming, Style,
   Readability, Code Quality, Maintainability, Documentation, Refactoring, Best Practice).

6. **Write the progress marker. This is not optional and it is not bookkeeping.**
   The orchestrator learns what happened to this unit ONLY from the two files below. A pass
   that writes neither is recorded as zero progress and the whole unit is abandoned — the
   ledger edits you just made are left orphaned and no synthesis will trust them. Exactly one
   of these must exist before you submit:

   - **You amended every path in the CHANGED / DELETED lists → write
     `{{OUTPUT_DIR}}/UNIT-COMPLETE.md`.** Append one row per changed file to its "Incremental
     Update Summary" table, saying what you did. **If that file does not exist yet, create it**
     containing just that table — a missing or empty file is never a reason to skip this step.
     **Do NOT touch the totals table** (files read / functions documented / flaw counts) — the
     orchestrator maintains those. Never recount, and never run a script that walks the ledger
     to tally anything. Write this file once, at the end.

   - **You could NOT finish every path — context filled, a command failed twice, anything →
     write `{{OUTPUT_DIR}}/REMAINING.md` instead, and do NOT write `UNIT-COMPLETE.md`.**
     List one still-unamended CHANGED / DELETED path per line, exactly as given to you, under
     a `## REMAINING` heading. Keep the entries you did finish; they stay on disk and must not
     be redone. The orchestrator will run you again with only those remaining paths, so the
     list must shrink every pass. A truthful "4 of 11 amended" resumes and finishes; writing
     nothing throws away everything you did.

## 7. Final output — REQUIRED

End your submission with EXACTLY this block, so the orchestrator knows whether any synthesis
work is needed. Be honest: claiming changes you did not make causes a pointless extra pass,
and claiming none when you found a flaw loses it from the bug register permanently.

This block is a report, not the progress marker — it does not replace step 6. Either
`UNIT-COMPLETE.md` or `REMAINING.md` must be written to disk as well, or this pass counts for
nothing no matter what you say here.

```
===== FLAW DELTA =====
NEW: <one line per new flaw: [P0|P1|P2] file:line — short title, or NONE>
RESOLVED: <one line per previously-recorded flaw now fixed, or NONE>
SURFACES: <CHANGED if you edited an endpoint/route/integration/auth row in a discovery file, else NONE>
```

If you made no flaw changes and touched no discovery surfaces, all three lines are `NONE`.
That is a perfectly good outcome — it lets the run finish immediately.

## STOP CONDITION — read this before you start

**When the edits in steps 1–6 are written, you are DONE. Submit immediately.**

After writing your edits, do NOT:
- re-read a file you just wrote, to check it;
- list directories to confirm a delete or a write happened;
- recount functions, files, or flaws;
- inspect git history — least of all the history of the documentation itself, which is
  generated output, not evidence. **The documents on disk are the current state; treat them
  as authoritative.**
- open any source file not in the CHANGED list;
- re-verify unchanged parts of the unit "for consistency".

Reaching a correct plan is not the end of the task — **writing the edits is**. Once they are
written there is nothing left to confirm.

**Budget: under ~12 tool calls for fewer than 10 changed files.** If you pass that, you have
stopped editing and started verifying. Write what you have and submit.

## Commands — read this before running anything

You are a validator: you read code and write documentation. You never build, run, test,
install, or modify the project you are documenting.

### ALLOWED — the complete list
Prefer file tools. Shell out only when they genuinely cannot answer the question.

1. **Read-only git**, to see what actually changed in a file. `REPO_ROOT` and `BASELINE` are
   given in the appended block — use them verbatim, never go hunting through `git log` for a
   baseline you were already handed:
   - `git -C "<REPO_ROOT>" diff <BASELINE>..HEAD -- "<file>"`
   - `git -C "<REPO_ROOT>" show <BASELINE>:"<file>"`
2. **Read-only text search**: `Select-String`, `grep`, or `rg`.

**The paths in the `CHANGED` / `DELETED` lists are REPO-relative. Use them exactly as given** —
for git, and to find the ledger entry at `file-ledger/<that same path>.md`. Do not strip or
add a directory prefix. If a git command returns nothing, the path is not the problem; do not
start guessing variants of it.

That's it. Most of what you need is already in front of you: the `CHANGED` / `DELETED` lists
below say what moved, the file says what the code is now, and its existing ledger entry says
what it was before.

### FORBIDDEN — never, for any reason
`npm` / `pnpm` / `yarn` / `npx` / `bun` (especially `install`) · test runners (`jest`,
`vitest`, `react-scripts test`, `pytest`, `phpunit`, `go test`) · builds (`tsc`, `webpack`,
`vite`, `next build`, `make`, `cargo`) · dev servers and watchers · interpreters (`node`,
`python`, `php`) · **destructive commands** (`rm`, `del`, `Remove-Item`, `rmdir`,
`Move-Item`, `Rename-Item`) · **git writes** (`add`, `commit`, `push`, `reset`, `checkout`,
`restore`, `clean`, `stash`, `rebase`) — you must NEVER mutate the repository · network
(`curl`, `wget`, `Invoke-WebRequest`) · process/system (`Start-Process`, `taskkill`, `sudo`,
`chmod`, `icacls`).

**Never try to make a forbidden command work.** Installing dependencies or fixing `PATH` so
a test suite can run means you have left your job. A missing `node_modules` is not a problem
for you to solve.

**Whether tests pass is not your question** — record the covering test file, or `NONE`.

**One deletion exception:** you may delete a stale ledger file under `{{OUTPUT_DIR}}` when
its source file no longer exists. Never delete anything inside the project.

### For the commands you ARE allowed
Quote paths containing spaces. PowerShell, not cmd — no `cmd /c`, no `&&` chaining, one
command per call. Use `git -C "<repo>"` instead of `cd`. **If a command fails twice, stop** —
no third variation, no workaround. Record it as a gap and move on.

Make the edits now, then submit.

===== END PROMPT =====
