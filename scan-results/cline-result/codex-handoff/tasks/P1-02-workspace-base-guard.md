# P1-02 — Set and Enforce AUTOFIX_WORKSPACE_BASE

**Severity:** P1  
**Category:** Security  
**Source finding:** SEC-C-03

---

## Problem

`assertWithinRoot()` in `router.ts` checks that the user's workspace is contained within `AUTOFIX_WORKSPACE_BASE`. But the check is skipped if the env var is not set (`if (allowedBase) { ... }`). The env var is not currently set.

Without it, the only boundary is the user-supplied `workspaceRoot` — which the user controls. A malicious user could supply `workspaceRoot=/` and `file=etc/passwd`.

---

## Fix

### Step 1: Set the env var

In `apps/api/.env`:
```
AUTOFIX_WORKSPACE_BASE=C:/Users
```
(or whatever parent directory contains all valid user workspaces on your server)

For Linux/cloud deployments: `/home` or `/workspace` or whatever your workspace parent is.

### Step 2: Make the guard unconditional

In `apps/api/src/integrations/autofix/router.ts`, change the guard from:

```typescript
const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE
if (allowedBase) {
  assertWithinRoot(resolvedRoot, allowedBase, 'workspaceRoot')
}
```

To:

```typescript
const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE
if (!allowedBase) {
  throw new Error('AUTOFIX_WORKSPACE_BASE env var is required but not set')
}
assertWithinRoot(resolvedRoot, allowedBase, 'workspaceRoot')
```

This ensures the server refuses to start processing autofix requests without a boundary configured.

---

## Verification

- Remove `AUTOFIX_WORKSPACE_BASE` from `.env`, restart, POST /autofix → 500 with clear error
- Set it to a parent of the workspace, POST /autofix with valid workspace → proceeds normally
- POST /autofix with `workspaceRoot` outside the base → 400 path traversal blocked
