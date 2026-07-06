# Codex Tasks Index

| Status | Task | Depends on | Expected output | Verification |
|---|---|---|---|---|
| Pending | [task-001-security-fixes](tasks/task-001-security-fixes.md) | None | Fix hardcoded creds, SQL injection, client-side auth | Security audit passes |
| Pending | [task-002-remove-dead-code](tasks/task-002-remove-dead-code.md) | None | Remove duplicates, empty files, orphaned code | Clean repo |
| Pending | [task-003-fix-code-quality](tasks/task-003-fix-code-quality.md) | task-002 | Fix typo, deduplicate methods, add CI | Lint passes |
| Pending | [task-004-add-tests](tasks/task-004-add-tests.md) | task-001 | Unit + E2E tests for untested modules | 80% coverage target |
| Pending | [task-005-production-hardening](tasks/task-005-production-hardening.md) | task-001, task-004 | Rate limiting, MFA, security headers | Security checklist |