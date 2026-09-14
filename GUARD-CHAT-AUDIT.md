# `/guard` + chat command audit — Villa Code extension

**Traced** 2026-09-13 20:28 EAT · branch `extension-upgrade` · extension v1.1.11
**Source of truth** `extensions/vscode/src/ui/SidebarViewProvider.ts` (345,412 B, mtime 20:16)

> **What was and wasn't run.** The API was probed live and every precondition `/guard`
> reads was checked on disk. `/guard` itself was **not** executed — it spends validation
> wallet dollars and needs a click inside the VS Code window. Every step below is read off
> the code path with the repo's actual values substituted in.

---

## 1. Status readout

| Check | Result |
|---|---|
| `GET /health` | ✅ 200 · healthy · v1 · uptime 21,562 s (~6 h) |
| `GET /api/v1/health` | ✅ 200 · `services.database: true` · 4 ms |
| `POST /api/v1/agent/plan` | ✅ 401 `AUTH_REQUIRED` — route live, gated |
| `POST /api/v1/validate/sync` | ✅ 401 `AUTH_REQUIRED` — route live, gated |
| `GET /api/v1/validation-wallet` | ✅ 401 `AUTH_REQUIRED` — route live, gated |
| `POST /api/v1/feedback/ai-run` | ✅ 401 `AUTH_REQUIRED` — route live, gated |
| Unknown route | ⚠️ 404 as Express HTML, not the JSON envelope |
| Extension build | ✅ `dist/extension.js` 20:18 > `src/.../SidebarViewProvider.ts` 20:16 — current |
| Engine `cline` | ❌ absent from `C:\nvm4w\nodejs\node_modules` (holds corepack, npm, openclaw, freebuff). `%APPDATA%\npm` not readable from this session — **unverified** |
| Impact prompt | ✅ `system-validation/docs-system/reverse-scan/06-impact-prompt.md`, 8,148 B |
| Git HEAD | ✅ `8a443f3` · last commit 9 Sep |
| Recorded baseline | ⚠️ `.validation-state.json` → `45db28b`, 9 Sep 18:19Z, no `pendingUnits` |
| Ledger evidence | ❌ 13 unit dirs under `scan-results/full-validation/services/`, **every `file-ledger/` empty** |
| `MASTER-BUG-REGISTER.md` | ❌ does not exist |
| Working tree | ⚠️ ≥4 files edited today, none committed since 9 Sep |

The API side is clean. Every problem below is on the extension side, and they start with
that baseline row: a commit is recorded as validated and nothing on disk backs it.

---

## 2. Trace — `/guard` against this workspace right now

| # | Step | Outcome here |
|---|---|---|
| 0 | Auth / API-key / credit gate (`:1103–1121`) | passes when logged in — but so must `/help` and `/clear`, see **G10** |
| 1 | `gitHead(root)` | → `8a443f3` · passes |
| 2 | `readScanState` (`:1484`) | → `45db28b` · passes on the commit field alone |
| 3 | `git diff 45db28b HEAD` | non-empty (3 commits) · guard proceeds |
| 4 | Working-tree edits (`:1509`) | "⚠ Skipping N file(s) with uncommitted edits" — today's work, excluded |
| 5 | ① `chatRunFullValidation({asSubStep:true})` | wallet charged; on success writes baseline → `8a443f3` |
| 6 | ② review changed files, 3 at a time, cap 30 | `renderMultiReviewToChat` posts `chatStreamEnd` → Stop vanishes mid-run |
| 7 | ③ impact pass | 13 ledger dirs handed over, all empty · register absent · engine likely missing |
| 8 | verdict + first 60 lines printed | first `BREAKING\|RISKY\|SAFE` token anywhere in the file wins |

---

## 3. Findings

### G1 · CRITICAL — a failed impact pass can never be retried
Step ① advances the baseline to HEAD; step ③ runs after it. If ③ fails (engine missing,
provider timeout, rate limit), the next `/guard` computes `git diff HEAD HEAD`, finds
nothing, and answers *"✓ No changes since the last validated commit. Nothing to guard."*
Unrepeatable until someone hand-edits the state file.
`chatRunGuard :1534 → :1627` · `writeScanState :2523`
**Fix** — thread `advanceBaseline:false` through `asSubStep`, hold the commit in memory,
write it only once ③ has produced a fresh `IMPACT-REPORT.md`.

### G2 · CRITICAL — the baseline gate checks a commit, not evidence
The precondition is `if (!state.commit)` and nothing more. Here that commit is recorded
and all 13 `file-ledger/` dirs are empty, so ② and ③ reason over documentation that does
not exist. `/validate-full` already refuses to do this to itself in three places
(`:2051`, `:2286`, `:2398`); guard never got the same treatment. `chatRunGuard :1484`
**Fix** — reuse `unitHasLedgerEvidence` in the gate; with no filled entries, stop with
"the recorded baseline has no documentation behind it — run /validate-full first".

### G3 · HIGH — the changes you want guarded are the ones it skips
Guard compares commits, so uncommitted work is excluded by design. Today that is every
edit made (`SidebarViewProvider.ts`, `ChatPlanner.ts`, `package.json`,
`.validationignore`); the last commit is 9 September. A command whose menu entry reads
"Did my changes break anything?" is answering about someone else's changes.
`chatRunGuard :1509` · `gitUncommittedFiles :2604`
**Fix** — add `/guard --dirty` diffing `baseline..worktree` and reviewing file contents
from disk (step ② already does exactly that). At minimum make the skip note actionable.

### G4 · HIGH — four `chatStreamEnd`s per run; Stop disappears and the next message is swallowed
`withChatRun` is meant to own one Stop control across all three steps. It doesn't:
`renderMultiReviewToChat`, `runClineHeadless` and `chatRunGuard` each post their own
`chatStreamEnd`, and the webview flips the button back to Send on the first one. The host
still has `chatBusy === true`, so the next message hits an early `return` and disappears
with no feedback at all.
`:1228`/`:1238` · `:1735`, `:1749` · `:3519` · `:1666` · drop site `:1099` · webview `:5721`
**Fix** — make the lifecycle a depth counter, or let only `withChatRun` post start/end.
Also: when a message is dropped for `chatBusy`, say so.

### G5 · HIGH — impact failure reports "engine not found" with no way out
`cline` is not in the global root that holds the other global CLIs. If that is the prefix
in use, both ① and ③ fail. The chat path tells you what to do; the scan path doesn't.
`runClineHeadless :3424` (bare string) vs `streamChatCline :4066` ("Install it: npm i -g cline")
**Fix** — share one message; better, resolve the launcher at activation and show engine
state in the panel, before a run rather than after paying for one.

### G6 · MEDIUM — stale and ignored ledger dirs are handed to the impact agent
`existingUnitDocDirs` accepts any directory where `file-ledger/` merely exists and never
consults `.validationignore`. The prompt introduces that list as "the REAL ledger
directories on disk" — here it will contain four excluded vendored units (`cline-main`,
`deepseek_v4_source_code`, `benchmark-test-files`, `test-full-repo`) and 13 empty folders.
`existingUnitDocDirs :2854` · `scanExcludes :3114`
**Fix** — filter through `scanExcludes(root)`; require ≥1 filled entry per directory.

### G7 · MEDIUM — the verdict is whichever word appears first in the file
`report.match(/\b(BREAKING|RISKY|SAFE)\b/)` matches anywhere, including the report's own
legend line — which the prompt instructs the agent to write. A BREAKING report can be
announced as SAFE. `chatRunGuard :1651`
**Fix** — anchor to the documented line:
`/^\s*(?:\d+\.\s*)?\*\*Verdict\*\*[^A-Z]*(BREAKING|RISKY|SAFE)/m`, and say "verdict line
missing" rather than guessing.

### G8 · MEDIUM — mistyped commands are billed as chat
The switch ends in `default: break;` ("unknown slash → treat as chat"), so `/gurde`,
`/gaurd` or any slip is sent to the planner and engine as prose: a paid turn producing
nothing, with no hint the command was wrong. `handleChatMessage :1155`
**Fix** — unknown first token → local reply with the nearest match, spend nothing.

### G9 · MEDIUM — three command lists, none of them complete
The `/` menu lists 8. `/help` lists a different 7 — missing `/guard` entirely while
advertising `/verbose`, which the menu doesn't show. The dispatcher accepts a dozen more
in neither: `/review`, `/rescan`, `/revalidate`, `/topup`, `/impact`, `/check-changes`,
`/scan`, `/validate`. `SLASH_COMMANDS :5626` · `/help :1158` · switch `:1129–1162`
**Fix** — one array of `{cmd, aliases, desc, local}`; menu renders it, `/help` prints it,
dispatcher switches on it.

### G10 · MEDIUM — `/help` and `/clear` require login, an API key and credits
The gate runs before the slash switch, so a logged-out / keyless / out-of-credit user
can't read help or clear the transcript. Their message isn't even echoed, because
`chatUserMessage` is posted after the gate. `handleChatMessage :1103–1126`
**Fix** — dispatch local-only commands (`help`, `clear`, `summary`, `verbose`, `topup`)
before the gate; everything that costs money stays behind it.

### G11 · MEDIUM — guard's truncation is quieter than its cap
Step ② names the files it drops past 30. Step ③ prints the first 60 lines of the impact
report with no indication there were more, under a verdict line that reads as final.
`chatRunGuard :1655`
**Fix** — "showing first 60 of N lines"; put the breakage count in the verdict line.

### G12 · LOW — the slash menu is mouse-only
Enter always sends raw text; no arrow keys, no highlighted row, no Tab-complete. `/gu` +
Enter sends the literal string, which lands in **G8**. The comment says keyboard handling
was pulled after it froze the webview. `initChatInput :5674–5690`
**Fix** — one `selectedIndex` variable; handle ArrowUp/Down/Tab/Enter only while the menu
has `.active`. No listener rebuilding, no event re-dispatch (that's what froze it).

### G13 · LOW — review progress counter can print the same number twice
`const idx = nextIndex - 1;` is read after `next()` returns while three workers mutate
`nextIndex`. `chatRunReview :1383–1385`
**Fix** — have `next()` return `{rel, idx}`.

### G14 · LOW — no CSP on the webview
`enableScripts: true` with no `Content-Security-Policy` meta. Not exploitable today
(`chatAddMessage` uses `textContent`; the slash menu's `innerHTML` renders a static local
array), but model output and validator issue text flow into this panel.
`resolveWebviewView :274` · `chatAddMessage :5481`
**Fix** — nonce-based CSP, `default-src 'none'` with explicit style/script sources.

### G15 · LOW — API error shape is inconsistent at the edges
Unmatched routes return Express's default HTML page, so a client parsing `error.code`
gets a syntax error instead of a 404. Separately, 401 bodies carry a full stack trace with
absolute paths — correctly gated on `NODE_ENV === 'development'`, so local-only.
`routes/index.ts` (no terminal 404 handler) · `middleware/errorHandler.ts :47`
**Fix** — a final `app.use` emitting the same JSON envelope with `NOT_FOUND`, mounted
after the route table and before `errorHandler`.

---

## 4. Where to start

1. **Make guard's precondition honest (G2).** One call to `unitHasLedgerEvidence` stops
   the next run from producing a verdict about nothing. Until then this repo's `/guard`
   output can't be trusted whatever it says.
2. **Move the baseline write behind step ③ (G1).** Otherwise every failed impact pass
   costs the ability to re-run it.
3. **Fix the stream lifecycle (G4).** The swallowed message is what makes the chat feel
   broken rather than slow, and it's a one-function change.
4. **Confirm the engine (G5).** Check `%APPDATA%\npm\node_modules\cline`. If it isn't
   there either, ① and ③ have never run on this machine and everything downstream is
   untested.
5. **Unify the command list and catch typos (G8, G9, G10).** Small, self-contained,
   removes the class of problem that starts every mistyped session.
6. **Then re-baseline.** Commit the current work → `/validate-full` once → confirm the
   ledgers are non-empty → *then* `/guard`. That's the first run whose verdict will mean
   anything.

---

*API probes were unauthenticated GET/POST requests against `http://localhost:3000`; none
mutated state. `/guard`, `/validate-full` and `/fix` were not executed.*
