---
name: validate-full
description: Deep-validate a whole repository, the way Villa's /validate-full does. Documents every source file layer by layer, proves no file was skipped, then writes the cross-service docs, the master bug register and a handoff pack. Run only when the user asks for a full validation of a repo.
disable-model-invocation: true
argument-hint: "[path to repo, default: current directory]"
allowed-tools: Bash(node *validate.js*) Read Grep Glob
---

# validate-full

You are the driver of a map/reduce scan. A script decides what is left to do; you dispatch subagents and report what the script says. **A layer is finished only when the script says every source file has a real ledger entry.** Never decide that yourself, never write ledger entries yourself, and never say "complete" unless the last `verify` printed `STATUS: COMPLETE`.

Let `V` mean `node "${CLAUDE_SKILL_DIR}/scripts/validate.js"`. Add `--root <dir>` to every call only if the user gave a path other than the current directory ($ARGUMENTS).

## Steps

1. **Plan.** Run `V plan`. Read its output: services, layers, file counts, and how much is already documented (a re-run keeps real entries and redoes only what is missing). If it says files belong to no service, tell the user they are not scanned.
   Tell the user in one or two lines what was found and that the scan can take a long time and uses their Claude plan.

2. **Scan loop.** Repeat until `verify` prints `COMPLETE` or `STALLED`:
   1. Run `V next`. It writes a brief file per layer and prints one `LAYER ...` line each, with the brief's path.
   2. Dispatch ONE `layer-scanner` subagent per LAYER line, **all in the same message so they run in parallel, in the foreground** (do not set run_in_background), so you receive every result before continuing. Each prompt is only: `Read <brief path> and follow it exactly.` Do not paste the brief or add instructions.
   3. Only when EVERY dispatched subagent has returned, run `V verify`. Never run `V next` again before `verify`: it refuses, because a second agent on the same layer would overwrite the first. It recomputes coverage from the real source files and prints a `STATUS:` line.
   - `INCOMPLETE`: loop again (the next brief contains only the files still missing).
   - `STALLED`: stop dispatching. Go to step 3 and report the result as partial.
   - `COMPLETE`: go to step 3.
   If a subagent reports an error such as rate limiting or quota, do not retry in a tight loop: run `V verify` once, tell the user what failed, and stop with a partial result.

3. **Synthesis.** Run `V reduce-brief`, then dispatch ONE `synthesizer` subagent with the prompt `Read <that path> and follow it exactly.`

4. **Finish.** Run `V finish`. If it says `NOT FINISHED`, do what it says. Otherwise report its output to the user: complete or partial, the coverage number, which layers are missing files if any, and where `COVERAGE.md` and `MASTER-BUG-REGISTER.md` are. Add the deployment verdict and P0/P1/P2 counts from the synthesizer's reply. Do not claim more than the script printed.

## Rules

- Scan output goes to `scan-results/` in each service. The scan must never modify source code; `verify` warns if a source file changed.
- Ledger files and `UNIT-COMPLETE.md` / `REMAINING.md` are written by subagents and the script, not by you.
- If the user wants to stop, run `V abort`. Everything documented so far is kept, and the next `/validate-full` continues from there.
- To skip vendored or generated folders, list their names in a `.validationignore` file at the repo root, one per line.
