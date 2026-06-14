# Discovered Project Structure — [PROJECT NAME]

> **Filled by**: Phase 1 of the reverse scan
> **Source**: package.json files, directory structure, CI config, .env.example
> **Purpose**: Complete map of what this project is, how it's organized, and what it uses

---

## Project Type
[ ] Single application
[ ] Monorepo (list all workspaces below)
[ ] Multi-repo (document each separately)

---

## Folder Layout

```
[project-root]/
├── [folder/]         [purpose]
├── [folder/]         [purpose]
└── [folder/]         [purpose]
```

For monorepos, document each app/package:

| App/Package | Path | Purpose | Framework | Entry Point |
|---|---|---|---|---|
| [name] | [path] | [what it does] | [Next.js/NestJS/etc] | [file] |
| [name] | [path] | [what it does] | [framework] | [file] |

---

## Tech Stack Inventory

| Layer | Technology | Version | Notes |
|---|---|---|---|
| Frontend framework | | | |
| Backend framework | | | |
| Database | | | |
| ORM/Query builder | | | |
| Auth | | | |
| File storage | | | |
| Email | | | |
| Payments | | | |
| Monitoring/Errors | | | |
| Testing (unit) | | | |
| Testing (E2E) | | | |
| CI/CD | | | |
| Containerization | | | |
| Hosting | | | |
| Package manager | | | |

---

## Available Scripts

| Command | What it does |
|---|---|
| `[command]` | [description] |
| `[command]` | [description] |

---

## Environment Variables

> Source: `.env.example` files

| Variable | Purpose | Required | Default | Notes |
|---|---|---|---|---|
| [VAR_NAME] | [what it does] | YES/NO | [default or none] | [any notes] |

**Variables referenced in code but NOT in .env.example:**
- `[VAR_NAME]` — found in `[file:line]`, not documented

**Variables in .env.example but NOT used in code:**
- `[VAR_NAME]` — may be stale

---

## CI/CD Pipeline

**Platform**: [GitHub Actions / GitLab CI / CircleCI / none]

| Job | Trigger | Steps | Enforces Quality Gate? |
|---|---|---|---|
| [job name] | [push to X / PR / manual] | [steps in order] | YES/NO |

**Missing quality gates**:
- [ ] No lint step
- [ ] No typecheck step  
- [ ] No test step
- [ ] No coverage threshold
- [ ] No security scan

---

## Dependencies Audit

**Total packages**: [n] direct + [n] transitive
**Known vulnerabilities**: (run `pnpm audit` and record results)

| Severity | Package | Vulnerability | Fix |
|---|---|---|---|
| HIGH | [package] | [CVE/description] | Upgrade to [version] |
| MODERATE | [package] | [description] | [fix] |

---

## Structure Findings

| Severity | Finding | Location | Fix |
|---|---|---|---|
| P1 | No .env.example | [location] | Create with all required vars |
| P1 | CI missing test gate | .github/workflows/ | Add test step |
| P2 | Outdated dependency with vulnerability | package.json | Upgrade |
