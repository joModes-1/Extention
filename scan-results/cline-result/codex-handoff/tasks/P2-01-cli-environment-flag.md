# P2-01 — Set isCliEnvironment=true in Autofix Context

**Severity:** P2  
**Category:** Architecture / Token Efficiency  
**Source finding:** FLAW-INT-03

---

## Problem

`src/core/prompts/system-prompt/components/editing_files.ts:84`:
```typescript
const autoFormattingSection = context.isCliEnvironment ? "" : AUTO_FORMATTING_SECTION
```

In headless autofix mode, `isCliEnvironment` is not set → the auto-formatting section (~150 tokens) is included in every system prompt. In headless mode there is no IDE, so auto-formatting cannot happen. These tokens are wasted and may confuse the model.

---

## Fix

Find where `SystemPromptContext` is built for autofix tasks. This is inside Cline's task initialization. The autofix-specific context needs `isCliEnvironment: true`.

If the `SystemPromptContext` is constructed inside the `Task` class (which it likely is), look in:
- `src/core/task/index.ts` — where the system prompt is assembled
- Or `src/core/prompts/system-prompt/index.ts` — where the context is passed

Add:
```typescript
isCliEnvironment: true,  // headless — no IDE auto-formatting
```

**Note:** This change requires a bundle rebuild: `cd cline-main/cline-main && node build-autofix-server.mjs`

---

## Verification

- API logs show system prompt without the `AUTO_FORMATTING_SECTION` content
- Token count per autofix request decreases by ~150
