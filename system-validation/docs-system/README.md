# Docs System

This folder is the reusable system. It is not a generated project scan.

## Folder Map

| Folder | Purpose |
|---|---|
| `forward-build/` | Guides and prompts for creating complete docs before coding. |
| `reverse-scan/` | Prompts and rules for scanning existing code and rebuilding missing docs. |
| `templates/` | Read-only examples used by both workflows. |
| `examples/` | Sample generated outputs that show expected detail and structure. |
| `archive/` | Historical notes and experience reports. |

## Template Folders

| Folder | Purpose |
|---|---|
| `templates/project-docs/` | The full 26-document system documentation example. |
| `templates/codex-handoff/` | The AI implementation handoff example. |
| `templates/quick-docs/` | Smaller standalone document templates. |

## Output Rule

Do not write generated project docs into `docs-system/`.

Write generated reverse-scan outputs to:

```text
scan-results/<project-slug>/
```

That keeps reusable framework files separate from project-specific results.
