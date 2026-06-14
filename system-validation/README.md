# AI Documentation System

This workspace contains a reusable documentation system for two workflows:

1. Build from docs first.
2. Reverse-scan an existing codebase and rebuild the missing docs.

## Folder Map

| Folder | Purpose |
|---|---|
| `docs-system/` | The reusable framework, prompts, templates, examples, and archive. |
| `scan-results/` | Generated scan outputs from real projects. |

## Start Here

For a new project where docs come before code, use:

- `docs-system/forward-build/00-overview.md`
- `docs-system/forward-build/09-ai-master-prompt.md`
- `docs-system/templates/project-docs/`
- `docs-system/templates/codex-handoff/`

For an existing project where code already exists, use:

- `docs-system/reverse-scan/00-overview.md`
- `docs-system/reverse-scan/01-master-scan-prompt.md`
- `docs-system/reverse-scan/02-scan-phase-guide.md`
- `docs-system/reverse-scan/03-flaw-detection-rules.md`

Generated reverse-scan work should go under:

```text
scan-results/<project-slug>/
  discovery/
  project-docs/
  codex-handoff/
```

The current real scan output is in:

```text
scan-results/ai-validator-reverse-scan/discovery/
```
