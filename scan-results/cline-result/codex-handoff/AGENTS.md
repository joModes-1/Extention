# AGENTS.md — cline-main Autofix Integration

This file tells any AI agent working on the Villa Code autofix system exactly how to operate.

---

## What This System Is

Villa Code uses the open-source Cline AI coding assistant (`cline-main/cline-main/`) as a headless code-editing engine. The engine is compiled to a CJS bundle (`dist-autofix/autofix-entry.cjs`) and loaded by `apps/api/src/integrations/autofix/cline-engine.ts`.

When a user triggers autofix from the CLI, this happens:
1. CLI sends issue to `POST /api/v1/autofix`
2. API builds a prompt with the issue JSON + full file content
3. API calls `controller.initTask(prompt, ..., workspaceRoot)`
4. Cline's AI loop calls `replace_in_file` with SEARCH/REPLACE blocks
5. Cline writes the patched file to disk
6. API CLI polls status until `didCompleteReadingStream = true`
7. CLI reads the diff and asks user to accept/reject

---

## Architecture Rules

1. **Never edit `dist-autofix/*.cjs` directly.** It is a compiled output. Edit `src/` files then rebuild.
2. **To rebuild the bundle:** `cd cline-main/cline-main && node build-autofix-server.mjs`
3. **The bundle rebuild does NOT happen automatically.** Source changes to cline-main require a manual rebuild AND an API restart.
4. **The API server auto-reloads on changes to `apps/api/src/`** via nodemon. Changes to `.env` require a manual restart.
5. **One active task at a time globally.** The Controller is a singleton. If you're testing, don't run two autofix requests concurrently.

---

## Key Files to Know

| File | Role |
|---|---|
| `apps/api/src/integrations/autofix/router.ts` | HTTP routes for autofix — prompt is built here |
| `apps/api/src/integrations/autofix/cline-engine.ts` | Boots and holds the singleton Controller |
| `cline-main/cline-main/src/autofix-entry.ts` | Bundle entry — what gets compiled |
| `cline-main/cline-main/src/core/assistant-message/diff.ts` | SEARCH/REPLACE apply logic |
| `cline-main/cline-main/src/core/prompts/system-prompt/components/editing_files.ts` | Tells AI to use replace_in_file |
| `cline-main/cline-main/build-autofix-server.mjs` | Build script |

---

## Environment Variables

| Variable | File | Effect |
|---|---|---|
| `PLATFORM_PROVIDER` | `apps/api/.env` | AI provider (`openrouter`) |
| `PLATFORM_API_KEY` | `apps/api/.env` | API key for AI provider |
| `PLATFORM_MODEL` | `apps/api/.env` | Model ID — CRITICAL for fix quality |
| `AUTOFIX_WORKSPACE_BASE` | `apps/api/.env` | Outer path traversal boundary (not currently set) |

---

## Definition of Done for Autofix Tasks

A fix is complete when:
- [ ] `node --check <fixed-file>` passes (for JS/TS files)
- [ ] The file diff shows ONLY the targeted change — no surrounding code removed
- [ ] The file line count is within ±10% of the original (regressions mean whole-file rewrites snuck through)
- [ ] `didCompleteReadingStream = true` in the status endpoint before timeout
- [ ] No `SyntaxError` in the API logs from cline-main

---

## What NOT to Do

- Do NOT force `write_to_file` in the prompt — it causes the model to regenerate and drop code
- Do NOT send multiple issues from the same file in a single `initTask()` call without re-reading the file between calls
- Do NOT use `deepseek/deepseek-v4-flash` for files longer than ~100 lines — the model's SEARCH/REPLACE accuracy degrades
- Do NOT set `isStreaming` completion detection — use `didCompleteReadingStream` instead
- Do NOT call `initTask()` while another task is active — check status endpoint first
