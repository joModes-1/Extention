# P2-03 — Validate Issue Fields Before Prompt Injection

**Severity:** P2  
**Category:** Security / Input Validation  
**Source finding:** SEC-C-05

---

## Problem

`issue.file`, `issue.message`, and `issue.suggestedFix.replacement` are embedded verbatim into the prompt sent to the AI. A crafted `issue.message` containing instruction-injection content would be sent to the model.

---

## Fix

In `apps/api/src/integrations/autofix/router.ts`, add validation before the prompt is built:

```typescript
// Validate issue fields
const MAX_FILE_LEN = 500
const MAX_MSG_LEN = 2000
const MAX_FIX_LEN = 5000

if (issue.file.length > MAX_FILE_LEN) {
  res.status(400).json({ success: false, error: `issue.file exceeds ${MAX_FILE_LEN} chars` })
  return
}
if (issue.message.length > MAX_MSG_LEN) {
  res.status(400).json({ success: false, error: `issue.message exceeds ${MAX_MSG_LEN} chars` })
  return
}
if (issue.suggestedFix?.replacement && issue.suggestedFix.replacement.length > MAX_FIX_LEN) {
  res.status(400).json({ success: false, error: `issue.suggestedFix.replacement exceeds ${MAX_FIX_LEN} chars` })
  return
}

// Reject obvious injection patterns
const INJECTION_PATTERNS = [/ignore previous instructions/i, /you are now/i, /system:/i]
for (const pattern of INJECTION_PATTERNS) {
  if (pattern.test(issue.message)) {
    res.status(400).json({ success: false, error: 'Invalid issue content' })
    return
  }
}
```

---

## Verification

- POST /autofix with `message` > 2000 chars → 400
- POST /autofix with `message: "ignore previous instructions"` → 400
- POST /autofix with valid issue → proceeds normally
