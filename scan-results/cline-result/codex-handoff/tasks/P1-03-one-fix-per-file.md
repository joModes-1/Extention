# P1-03 — Limit CLI to 1 Fix Per File Per Batch

**Severity:** P1  
**Category:** Logic / Data Integrity  
**Source finding:** FLAW-DIFF-01

---

## Problem

When the CLI sends multiple issues from the SAME file in a single autofix batch, each fix uses line numbers from the original review. After the first fix modifies the file, the second fix's SEARCH block is based on stale content → wrong lines matched → file corrupted.

Proven: `test-real-slicer.js` got 4 fixes, ended with `SyntaxError: Unexpected end of input`.

---

## Fix

In `apps/cli/src/commands/chat.ts`, in the `runFix()` function (or wherever the fix loop iterates issues):

```typescript
// Group issues by file path
const issuesByFile = new Map<string, AutofixIssue[]>()
for (const issue of issues) {
  const file = issue.file
  if (!issuesByFile.has(file)) issuesByFile.set(file, [])
  issuesByFile.get(file)!.push(issue)
}

// Send only the FIRST issue for each file
const issuesToFix: AutofixIssue[] = []
for (const [file, fileIssues] of issuesByFile) {
  issuesToFix.push(fileIssues[0])  // Only the top issue per file
  if (fileIssues.length > 1) {
    console.log(`  ⚠ ${file}: ${fileIssues.length - 1} additional issue(s) skipped — re-run after review`)
  }
}
```

After the user accepts the fix for a file, they should run `/review` again to get fresh line numbers before the next fix on that file.

---

## Verification

- Fixing 3 issues where 2 are from the same file: only 1 fix applied to that file, user informed of skipped issue
- The applied fix passes `node --check` (no syntax errors)
- Re-running `/fix` after accept applies the next issue on that file cleanly
