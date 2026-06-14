# TASK-032 — Fix Autofix: 3 Bugs Causing File Edits to Revert

**Severity**: P1  
**Category**: Feature  
**Effort**: M (1-2 days + rebuild)  
**Depends on**: TASK-007 (sandbox workspaceRoot) should be done first  

---

## Context

The autofix feature runs end-to-end (Cline receives the task, calls the AI, generates a diff) but all file changes revert after approximately 3.5 seconds. Three specific bugs cause this:

1. **Bug 1**: `host-provider-standalone.ts` — workspace path is cleared inside `initTask()`
2. **Bug 2**: `FileEditProvider.saveDocument()` — returns `false` for empty string content
3. **Bug 3**: `DiffViewProvider.saveChanges()` — ignores the `false` return value from `saveDocument()`

After fixing, you must rebuild `dist-autofix/`:
```bash
cd cline-main/cline-main && npm run build:autofix
```

## Files to Change (in cline-main/cline-main/src/)

### Bug 1: `hosts/host-provider-standalone.ts`

Find `initTask()` method. Look for any line that clears or resets `workspacePath` or `workspaceRoot`. The bug is that the workspace root is set correctly on construction but then cleared during task initialization.

**Fix**: Ensure `workspacePath` is preserved through `initTask()`. Look for:
```typescript
this.workspacePath = ''; // or undefined, or null
```
Change to preserve the value:
```typescript
// Don't reset workspacePath here — it was set in constructor
```

### Bug 2: `integrations/editor/FileEditProvider.ts`

Find `saveDocument()` method. Look for the condition that handles empty content:
```typescript
if (!content) return false; // BUG: empty string is falsy but valid
```
**Fix**:
```typescript
if (content === undefined || content === null) return false;
// Allow empty string — it's valid to write an empty file
```

### Bug 3: `integrations/editor/DiffViewProvider.ts`

Find `saveChanges()` method. Look for the call to `saveDocument()`:
```typescript
await this.fileEditProvider.saveDocument(filePath, newContent);
// BUG: return value not checked
```
**Fix**:
```typescript
const saved = await this.fileEditProvider.saveDocument(filePath, newContent);
if (!saved) {
  throw new Error(`Failed to save document: ${filePath}`);
}
```

---

## Step-by-Step Implementation

1. Open `cline-main/cline-main/src/hosts/host-provider-standalone.ts`
2. Find `initTask()` — locate where workspacePath gets cleared — remove the clear
3. Open `cline-main/cline-main/src/integrations/editor/FileEditProvider.ts`
4. Find `saveDocument()` — fix the empty-string false-return
5. Open `cline-main/cline-main/src/integrations/editor/DiffViewProvider.ts`
6. Find `saveChanges()` — add return value check
7. Rebuild:
   ```bash
   cd cline-main/cline-main
   npm run build:autofix
   ```
8. The built files at `dist-autofix/autofix-entry.cjs` and `host-provider-standalone.cjs` should now be updated

---

## Testing

1. Start the API
2. Open a test file in VS Code
3. Trigger autofix via `POST /api/v1/autofix` with a simple task ("fix the typo in line 5")
4. Wait ~5 seconds
5. Verify the file change persists (was previously reverting after 3.5s)
6. Check that `paidAt` is not set to test idempotency separately

---

## Definition of Done

- [ ] All 3 bugs fixed in source
- [ ] `dist-autofix/` rebuilt (commit the new .cjs files)
- [ ] File edit from autofix persists for > 10 seconds without reverting
- [ ] API returns successful `taskId` and status reaches `completed`
- [ ] TASK-007 (sandbox workspaceRoot) must also be done before this is safe to enable in production
