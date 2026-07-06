# Risk Register

| Risk ID | Risk | Category | Probability | Impact | Mitigation | Status |
|---|---|---|---|---|---|---|
| R-001 | Hardcoded credentials exposed | Security | High | High | Remove from source, use env vars | OPEN |
| R-002 | Client-side auth bypass | Security | High | High | Add server-side verification | OPEN |
| R-003 | No CI pipeline causes regression | Process | Medium | Medium | Add GitHub Actions | OPEN |
| R-004 | Dead code causes confusion | Maintainability | Medium | Low | Remove duplicate files | OPEN |
| R-005 | No rate limiting enables brute-force | Security | Medium | High | Add rate limiting middleware | OPEN |