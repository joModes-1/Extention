# CODEX Tasks Index — cline-main Autofix Remediation

Tasks are ordered by priority. Each has a corresponding task file under `tasks/`.

---

## P0 Tasks (Production Blockers)

| # | Task File | Title |
|---|---|---|
| 1 | `tasks/P0-01-rotate-api-key.md` | Rotate exposed OpenRouter API key |
| 2 | `tasks/P0-02-upgrade-model.md` | Upgrade autofix model from deepseek-flash |

## P1 Tasks (Fix Before Next Release)

| # | Task File | Title |
|---|---|---|
| 3 | `tasks/P1-01-rate-limit-autofix.md` | Add rate limiting to /autofix route |
| 4 | `tasks/P1-02-workspace-base-guard.md` | Set and enforce AUTOFIX_WORKSPACE_BASE |
| 5 | `tasks/P1-03-one-fix-per-file.md` | Limit CLI to 1 fix per file per batch |
| 6 | `tasks/P1-04-concurrent-task-guard.md` | Guard against concurrent task requests |

## P2 Tasks (Technical Debt)

| # | Task File | Title |
|---|---|---|
| 7 | `tasks/P2-01-cli-environment-flag.md` | Set isCliEnvironment=true in autofix context |
| 8 | `tasks/P2-02-bundle-prebuild.md` | Automate bundle rebuild in dev workflow |
| 9 | `tasks/P2-03-issue-field-validation.md` | Validate issue fields before prompt injection |
