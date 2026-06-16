# CLI → Autofix Integration

How the Villa AI CLI connects to the Cline-powered autofix pipeline so you can
say "fix it" in the terminal and have issues fixed on disk.

---

## 1. The Big Picture

```
┌─────────────┐   HTTP    ┌──────────────────┐   in-process   ┌─────────────┐
│  CLI (chat) │ ───────▶  │  API /autofix    │ ─────────────▶ │  Cline      │
│  "fix it"   │  POST     │  router.ts       │  controller    │  (bundle)   │
│             │ ◀───────  │                  │ ◀───────────── │  writes file│
└─────────────┘  taskId   └──────────────────┘   fs.writeFile └─────────────┘
       │                                                              │
       └──────────────── reads the SAME file on disk ◀───────────────┘
                         (CLI runs locally, verifies the fix itself)
```

The CLI and the files being fixed are on the **same machine**. The API+Cline do
the actual editing; the CLI verifies success by reading the file off disk.

---

## 2. Two-Step Mental Model: Review → Fix

The CLI fixes the issues from your **last review**. It cannot fix what it hasn't
found, so the order is always:

```
❯ review src/auth.ts      # 1. find issues  → stored in session.lastReview
❯ fix it                  # 2. fix them     → sends each issue to autofix
```

`session.lastReview` is an in-memory `Map<filePath, Issue[]>` held for the
duration of the chat session. Every review writes into it; every fix reads from it.

---

## 3. What Was Added

| File | Purpose |
|------|---------|
| `src/client/AutofixClient.ts` | **New.** HTTP wrapper around the 5 autofix API endpoints. |
| `src/commands/chat.ts` | **Modified.** Added `/fix` command, "fix" intent detection, and the `runFix` orchestrator + disk-based success detection. |

### 3a. `AutofixClient` — the HTTP bridge

One method per autofix endpoint, each sending the account's auth header
(`Authorization: Bearer <jwt>`, via `authManager.authHeaders()`):

| Method | Calls | Returns |
|--------|-------|---------|
| `start(workspaceRoot, issue)` | `POST /api/v1/autofix` | `{ taskId, workspaceId }` or `{ alreadyResolved }` |
| `status(taskId)` | `GET /api/v1/autofix/:taskId/status` | task state flags |
| `diff(taskId, …)` | `GET /api/v1/autofix/:taskId/diff` | unified diff |
| `accept(taskId, …)` | `POST /api/v1/autofix/:taskId/accept` | keep changes |
| `reject(taskId, …)` | `POST /api/v1/autofix/:taskId/reject` | restore original |

### 3b. `/fix` command + "fix" intent

- Slash command: `/fix` (all), `/fix <file>` (one file)
- Natural language: `isFixIntent()` matches "fix it", "apply fixes", "autofix",
  "resolve the issues", "fix src/x.ts" — routed to the same `runFix`.

---

## 4. End-to-End Flow (what happens on "fix it")

```
runFix(session, root, target?)
   │
   ├─ guard: logged in?  issues in session.lastReview?
   │
   ├─ build work list: [{file, issue}, …]  (optionally filtered to one file)
   │   capped at MAX_FIXES_PER_RUN (10) per run
   │
   └─ for each {file, issue}, sequentially:
        │
        ├─ before = read file from disk            ← baseline snapshot (CLI-side)
        │
        ├─ toAutofixIssue(file, issue)             ← map review Issue → API shape
        │     { file, line, severity, type, message, suggestedFix }
        │
        ├─ AutofixClient.start(root, issue)        ← POST /api/v1/autofix
        │     • backend reads the file
        │     • short-circuits if suggestedFix already present (alreadyResolved)
        │     • boots Cline (first call only), sets workspace, auto-approve edits
        │     • builds the prompt (see §5), runs the task, returns taskId
        │
        ├─ waitForFileFix(taskId, absFile, before) ← see §6
        │     watches the FILE ON DISK until it changes
        │
        └─ report: ✔ fixed | already-ok | no change | timed out
   │
   └─ summary: "X fixed · Y already-ok · Z failed" + list of changed files
```

---

## 5. The Prompt the API Sends to Cline

For each issue, the backend ([integrations/autofix/router.ts](../api/src/integrations/autofix/router.ts))
builds this prompt and hands it to the Cline controller:

```
CRITICAL: You MUST call `write_to_file` with the fixed file content.
Do NOT call `attempt_completion` without first calling `write_to_file`.

You are an AI code fixer. Apply exactly ONE minimal fix for the issue below.

Issue (JSON):
{ "file": "...", "severity": "...", "message": "...", "suggestedFix": {...} }

File path (relative to workspace root): <relative path>

Current file content:
<entire file>

Now call `write_to_file` with the complete fixed file content.
```

Cline sends this to the configured model (`PLATFORM_PROVIDER` / `PLATFORM_MODEL`,
e.g. OpenRouter → deepseek), receives a `write_to_file` tool call, and its
`FileEditProvider` writes the new content straight to disk.

---

## 6. Why Success Is Detected By Reading the File (not the API flags)

The autofix author confirmed the status flags are **cosmetically unreliable**:
`didEditFile`, `didFinishStream`, and even the diff's `hasChanges` are often read
**before** Cline's `fs.writeFile` actually lands — so they say "no change" while
the file really did get fixed.

Because the **CLI runs on the same files**, it sidesteps the flags entirely.
`waitForFileFix`:

1. Records `before` = file content prior to the fix.
2. Polls every 2s and re-reads the file. **The instant the bytes differ → `changed` (success).**
3. Uses `status` only to know the task *finished*, then keeps watching for a
   grace window (the write can lag the "finished" signal).
4. On overall timeout, does a **final disk check** — "times out but works" still
   counts as fixed if the file changed.

So in the CLI, **"fixed" means the bytes on disk actually changed** — the same
source of truth you'd get from `git diff`.

---

## 7. How To Use It

```
# 1. point the CLI at your backend (once)
/url http://localhost:3000

# 2. log in (autofix runs through your account's AI)
/login

# 3. review, then fix
review src/commands/validate.ts
fix it                       # or:  /fix          (all last-review issues)
                             # or:  /fix src/commands/validate.ts   (one file)
                             # or:  fix src/commands/validate.ts    (natural language)

# 4. verify
git diff
```

---

## 8. Requirements & Caveats

- **Logged in** — autofix uses the account AI pipeline (`/login`).
- **Backend autofix must be working** — Cline bundle built + `PLATFORM_API_KEY`
  set on the API. Verify with `apps/api/test-e2e-autofix.mjs`.
- **Run the CLI from the project root** whose files you're fixing — `workspaceRoot`
  is the CLI's `process.cwd()`, and the API joins `issue.file` to it.
- **Sequential & slow** — one issue at a time, up to ~150s each (model speed),
  capped at 10 issues per `/fix`. Re-run to continue.
- **Review first** — `fix` operates on the last review's issues only.
- **Verify with `git diff`** — fixes are written straight to disk; there's no
  staging. Use git to review/revert.

---

## 9. Files Reference

- CLI client: `apps/cli/src/client/AutofixClient.ts`
- CLI command + orchestration: `apps/cli/src/commands/chat.ts` (`runFix`, `waitForFileFix`, `toAutofixIssue`)
- API endpoints: `apps/api/src/integrations/autofix/router.ts`
- Cline boot: `apps/api/src/integrations/autofix/cline-engine.ts`
- E2E reference: `apps/api/test-e2e-autofix.mjs`
