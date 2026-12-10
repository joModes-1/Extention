# villa-validate

Villa's `/validate-full` for Claude Code, free to run on your own Claude plan: no Villa account, wallet or proxy.

It documents **every source file** of a repository, layer by layer, in parallel subagents with fresh contexts. A script, not the model, decides when a layer is done (every source file has a real ledger entry), sends back whatever is missing, and refuses to let the run end early. A final synthesis writes the cross-service docs, a master bug register (`BUG-001`…), and a handoff pack.

## Install

Needs Claude Code and Node.js.

```
claude --plugin-dir /path/to/plugins/villa-validate      # try it for one session
```

or add this repo as a marketplace and install it (`/plugin`). Then, in the repo you want to validate:

```
/villa-validate:validate-full
```

## What you get

Per service, under `<service>/scan-results/full-validation/`:

- `COVERAGE.md` — documented vs real source files per layer, with the missing files listed
- `services/<layer>/file-ledger/<path>.md` — one entry per source file
- `services/<layer>/discovery/*.md` — structure, database, auth, API, business logic, frontend, integrations

At the workspace root: `scan-results/full-validation/MASTER-BUG-REGISTER.md`, `cross-service.md`, `project-docs/`, `ai-handoff/`.

Re-running continues where it stopped: real entries are kept, only missing files are redone. It uses the same layout as the Villa VS Code extension, so runs from either are interchangeable.

## Notes

- A big repo means many subagents; it can take a long time and use a lot of your plan.
- To skip vendored folders, put their names in `.validationignore` (one per line) at the repo root.
- `node skills/validate-full/scripts/validate.js abort` stops guarding a run.
- The scripts are built from the extension source: `npm run build:plugin` in `extensions/vscode`.
