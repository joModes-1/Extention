# P0-02 — Upgrade Autofix Model from deepseek-flash

**Severity:** P0  
**Category:** Logic / Reliability  
**Source finding:** FLAW-INT-04

---

## Problem

`PLATFORM_MODEL=deepseek/deepseek-v4-flash` in `apps/api/.env`. This is a small fast model that generates approximate SEARCH/REPLACE blocks. The SEARCH content must match the file EXACTLY for `constructNewFileContent()` to work without falling back to fuzzy matching.

Proven failures:
- Corrupted `test-real-slicer.js` when 4 fixes were batched on the same file
- Wrong lines replaced due to block-anchor fallback matching wrong location
- `SyntaxError: Unexpected end of input` after multi-fix runs

---

## Candidate Models (Test in This Order)

1. `deepseek/deepseek-chat-v3-0324` — DeepSeek V3, much stronger at code editing
2. `anthropic/claude-3-5-haiku` — Very strong SEARCH/REPLACE compliance
3. `google/gemini-flash-1.5-8b` — Fast and accurate for code

---

## Test Procedure

Before changing production:

1. Copy a real 200-300 line file to a temp folder
2. Trigger `/api/v1/autofix` with a simple, clear issue (e.g., add a missing `.catch()`)
3. Check: Does `node --check <file>` pass after the fix?
4. Check: Is the diff minimal (only the targeted lines changed)?
5. Repeat with 3 different issues on 3 different files
6. If all 3 pass: update `PLATFORM_MODEL` in `.env`

---

## Change

In `apps/api/.env`:
```diff
- PLATFORM_MODEL=deepseek/deepseek-v4-flash
+ PLATFORM_MODEL=deepseek/deepseek-chat-v3-0324
```

Restart the API server after changing (nodemon does NOT watch `.env`). Touch `apps/api/src/server.ts` to force a reload.

---

## Verification

- Autofix test file passes `node --check` after fix
- Diff shows only targeted lines changed
- No `constructNewFileContent` errors in API logs
