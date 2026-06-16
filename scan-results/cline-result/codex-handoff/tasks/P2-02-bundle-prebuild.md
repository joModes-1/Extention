# P2-02 — Automate Bundle Rebuild in Dev Workflow

**Severity:** P2  
**Category:** Developer Experience  
**Source finding:** FLAW-INT-02

---

## Problem

If a developer modifies `cline-main/cline-main/src/` (e.g., to tune the system prompt), they must manually run `node build-autofix-server.mjs` and restart the API. There is no automatic step, and it's easy to forget.

---

## Fix

Add a `predeploy` or `predev` step. In `apps/api/package.json`:

```json
{
  "scripts": {
    "prebuild": "node ../../cline-main/cline-main/build-autofix-server.mjs",
    "prestart": "node ../../cline-main/cline-main/build-autofix-server.mjs"
  }
}
```

Or add it to `turbo.json` as a dependency of the api build task:

```json
{
  "pipeline": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "build-autofix": {
      "cache": false,
      "outputs": ["dist-autofix/**"]
    },
    "api#build": {
      "dependsOn": ["cline-main#build-autofix"]
    }
  }
}
```

---

## Verification

- Running `pnpm run build` at the monorepo root also rebuilds `dist-autofix/autofix-entry.cjs`
- Bundle timestamp updates after rebuilding
