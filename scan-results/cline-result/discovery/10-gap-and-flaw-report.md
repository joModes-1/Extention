# 10 — Gap and Flaw Report: cline-main Autofix Integration

---

## Section A: Feature Gaps

| Gap | Status | Evidence |
|---|---|---|
| Multi-user concurrent autofix | MISSING | Singleton controller, one task at a time |
| Model quality gate | MISSING | deepseek-flash used; no validation that model can do SEARCH/REPLACE |
| Task timeout within cline-main | MISSING | Villa Code polls externally; no internal abort |
| Bundle rebuild automation | MISSING | Manual `node build-autofix-server.mjs` required after source changes |
| `isCliEnvironment` flag for headless mode | PARTIAL | Flag exists in cline-main, not set by Villa Code |
| Rate limiting on `/autofix` route | MISSING | No rate limit middleware applied |
| `AUTOFIX_WORKSPACE_BASE` env guard | PARTIAL | Code exists, env var not set |

---

## Section B: Security Findings (Prioritized)

| ID | Severity | Title |
|---|---|---|
| SEC-C-01 | P0 | Live OpenRouter API key committed to `.env` |
| SEC-C-03 | P1 | Path traversal outer boundary only enforced if `AUTOFIX_WORKSPACE_BASE` is set |
| SEC-C-02 | P1 | No rate limiting on `/autofix` (AI cost amplification) |
| SEC-C-04 | P1 | Singleton controller leaks workspace state between users |
| SEC-C-05 | P2 | No length/content validation on issue fields before prompt injection |
| SEC-C-06 | P2 | Bundle includes all 30+ provider adapters (unnecessary) |

---

## Section C: Architecture Findings

| ID | Severity | Title |
|---|---|---|
| FLAW-INT-01 | P1 | Singleton Controller — no concurrency support |
| FLAW-INT-02 | P1 | Bundle not rebuilt automatically after source changes |
| FLAW-INT-04 | P0 | Model (deepseek-flash) too weak for reliable SEARCH/REPLACE |
| FLAW-INT-05 | P1 | Completion-wait deadlock in headless mode |
| FLAW-INT-03 | P2 | `isCliEnvironment` not set — auto-formatting section wastes tokens |

---

## Section D: Logic Findings

| ID | Severity | Title | Location |
|---|---|---|---|
| FLAW-DIFF-01 | P1 | Multiple separate `replace_in_file` calls on same file cause stale-index corruption | `diff.ts` — each call must use updated file as input |
| FLAW-DIFF-02 | P2 | Block-anchor fallback may match wrong location in large files with repeated patterns | `diff.ts:blockAnchorFallbackMatch` |
| FLAW-TASK-01 | P1 | Task lock acquired but never explicitly released on error | `controller/index.ts` — if `startTask` throws, lock may persist |

---

## Section E: Prioritized Action Plan

### P0 — Fix Immediately

1. **Rotate the OpenRouter API key** — the current key in `apps/api/.env` is exposed in git history. Rotate at OpenRouter dashboard, update `.env`, add `.env` to `.gitignore`.

2. **Upgrade the model** — change `PLATFORM_MODEL` from `deepseek/deepseek-v4-flash` to a model proven to handle exact SEARCH/REPLACE blocks (e.g., `deepseek/deepseek-chat-v3-0324` or `anthropic/claude-3-5-haiku`). Test with a 300-line file before deploying.

### P1 — Fix Before Next Release

3. **Add rate limiting to `/autofix`** — apply `rateLimit` middleware to the autofix router.

4. **Set `AUTOFIX_WORKSPACE_BASE`** — add to `.env` and make the guard unconditional.

5. **Fix concurrent access** — either queue autofix requests (process one at a time per user with 403/429 if busy) or spawn separate Controller instances per request.

6. **Detect `consecutiveMistakeCount >= 3`** in the CLI polling loop and abort the task rather than waiting for the 150s timeout.

7. **One fix per file per CLI run** — if the CLI sends multiple issues from the same file in one batch, limit to one issue, then require re-review before the next. This prevents stale SEARCH block collisions.

### P2 — Technical Debt

8. **Set `isCliEnvironment: true`** in autofix context to trim unnecessary tokens from the system prompt.

9. **Add `prebuild` script** to `apps/api/package.json` that runs `node ../../cline-main/cline-main/build-autofix-server.mjs` so the bundle is never stale.

10. **Add max-length validation** on `issue.file`, `issue.message`, `issue.suggestedFix.replacement` before they enter the prompt.
