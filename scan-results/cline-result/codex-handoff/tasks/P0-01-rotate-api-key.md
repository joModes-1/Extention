# P0-01 — Rotate Exposed OpenRouter API Key

**Severity:** P0  
**Category:** Security  
**Source finding:** SEC-C-01

---

## Problem

`apps/api/.env` line 50 contains a live OpenRouter API key:
```
PLATFORM_API_KEY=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
```

This file is tracked in git. The key is in git history and visible to anyone with repo access.

---

## Steps

1. Go to OpenRouter dashboard → API Keys → Revoke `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`
2. Generate a new key
3. Update `apps/api/.env` with the new key (this is a local file — do not commit it)
4. Add `apps/api/.env` to `apps/api/.gitignore` if not already there
5. Add `apps/api/.env.example` with placeholder: `PLATFORM_API_KEY=sk-or-v1-your-key-here`
6. Verify the new key works by starting the API and triggering a validation

---

## Verification

- `git log --all -- apps/api/.env` shows no file tracked
- API starts without error
- `/api/v1/health` returns 200
