# Codex Implementation Rules

1. Fix P0 security issues first: hardcoded creds, SQL injection, client-side auth
2. Remove dead code: 3 duplicate files, empty file, orphaned code fragments
3. Fix bugs: `actionses` typo in FixCodeActionProvider.ts:117
4. Deduplicate: `computeCharacterDiff()` in InlineDiffProvider.ts
5. Add tests: unit tests for untested modules, E2E for delivery workflow
6. Add CI pipeline: GitHub Actions with lint/test/build
7. Never introduce new hardcoded secrets
8. Never bypass server-side auth
9. Always update docs when behavior changes