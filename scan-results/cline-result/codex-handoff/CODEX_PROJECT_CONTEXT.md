# CODEX Project Context — cline-main Autofix Engine

---

## What Was Scanned

`cline-main/cline-main/` — the autofix execution surface only.  
865 TypeScript source files exist; ~15 were deeply scanned (the autofix path).

---

## The Core Problem We Solved (and Why It Matters)

When Villa Code's autofix first ran, it was configured to force `write_to_file` (whole-file rewrite). The model (`deepseek/deepseek-v4-flash`) regenerated entire 300-line files from scratch and dropped code. Files were destroyed.

The fix was to remove the forced `write_to_file` instruction from the prompt and let Cline use its native `replace_in_file` default (SEARCH/REPLACE surgical blocks). This is now in place in `apps/api/src/integrations/autofix/router.ts`.

**But the remaining problem is the model.** DeepSeek V4 Flash generates approximate SEARCH blocks. When the SEARCH content doesn't exactly match the file, `constructNewFileContent()` falls back to fuzzy matching — which can match the wrong location or corrupt multi-edit files.

---

## The SEARCH/REPLACE Contract

When the AI calls `replace_in_file`, it writes:

```
------- SEARCH
[exact content from the current file]
=======
[new content to replace it with]
+++++++ REPLACE
```

`diff.ts` takes this and applies it to the file via `constructNewFileContent()`. The SEARCH block MUST match the current file exactly (after any previous edits in the same task). If it doesn't:
1. Line-trimmed fallback is tried (whitespace-insensitive)
2. Block-anchor fallback is tried (first+last line of block)
3. Full-file search is tried
4. Throws error → AI gets error → AI may retry (or give up if `consecutiveMistakeCount >= 3`)

**The root cause of the corruption we saw:** Multiple issues sent to the same file in one batch. The AI applied the first fix, then tried to apply the second using line numbers from the ORIGINAL file — but the first fix had already shifted those lines. The SEARCH block matched the wrong location, creating a nested duplicate loop.

---

## Current State of the Autofix System

| Component | Status |
|---|---|
| Prompt forces write_to_file | FIXED — removed |
| replace_in_file surgical edits | WORKING for single-fix-per-file |
| Multi-fix-same-file in one batch | BROKEN — stale line numbers cause corruption |
| Model quality | RISK — deepseek-flash misses exact SEARCH blocks |
| Concurrent users | BROKEN — singleton Controller |
| Rate limiting on /autofix | MISSING |
| CLI polling with disk-based detection | WORKING |
| Accept/reject flow | WORKING |

---

## How the Prompt is Built (router.ts ~lines 156-170)

```javascript
const isNewOrEmpty = fileContent.trim().length === 0
const editGuidance = isNewOrEmpty
  ? `The file is empty or new — use the write_to_file tool to create it.`
  : `Use the replace_in_file tool with a focused SEARCH/REPLACE block...`

const prompt =
  `You are an AI code fixer... Apply exactly ONE minimal targeted fix...\n\n` +
  `${editGuidance}\n\n` +
  `Issue (JSON):\n${JSON.stringify(issue, null, 2)}\n\n` +
  `File path: ${issueFilePath}\n\n` +
  `Current file content:\n\`\`\`\n${fileContent}\n\`\`\`\n\n` +
  `Make the minimal edit now...`
```

The issue + full file content is sent on every request. For large files this means high token usage.

---

## The Headless Completion Problem

Cline's `AttemptCompletionHandler` waits for a human to click "Start New Task" in VS Code. In headless mode, no human responds. Villa Code works around this by polling `taskState.didCompleteReadingStream` — when the stream ends, it considers the task done. This works but leaves the task in a "zombie awaiting" state inside Cline until the server restarts.

---

## Recommended Next Actions (Priority Order)

1. **Change model** to `deepseek/deepseek-chat-v3-0324` or `anthropic/claude-3-5-haiku`
2. **Limit CLI to 1 issue per file per run** — prevent stale-index corruption
3. **Add rate limiting** to `/autofix` route
4. **Set `AUTOFIX_WORKSPACE_BASE`** in `.env` and make the guard unconditional
5. **Rotate the OpenRouter API key** — it's exposed in git history
