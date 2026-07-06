# Production Readiness Runbook

## Pre-Release Checklist
1. Remove hardcoded credentials from panel/test.php
2. Fix SQL injection in panel/test.php
3. Implement server-side auth verification for delivery app
4. Remove duplicate files (panel/test.ts, test2.ts, test3.ts)
5. Fix `actionses` typo in FixCodeActionProvider.ts
6. Remove dead code (diagnostics/new.ts)
7. Add CI pipeline (GitHub Actions)
8. Write tests for untested modules
9. Add rate limiting
10. Add security headers

## Health Checks
- VS Code extension: Load in development host → verify commands register
- Delivery app: Navigate all routes → verify API integration

## Rollback
- Keep previous VS Code extension `.vsix` available
- For delivery app, Netlify provides instant rollback to previous deploy