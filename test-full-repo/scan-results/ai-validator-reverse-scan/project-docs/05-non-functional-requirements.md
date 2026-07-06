# Non-Functional Requirements

| ID | Category | Requirement | Rationale | Target | Status |
|---|---|---|---|---|---|
| NFR-001 | Performance | Incremental validation should be fast | Developer UX | <500ms for typical file changes | PARTIAL |
| NFR-002 | Security | No hardcoded secrets | Prevent credential leaks | 0 hardcoded secrets | MISSING |
| NFR-003 | Security | Server-side auth for all protected routes | Prevent unauthorized access | All routes verify JWT | MISSING |
| NFR-004 | Security | Rate limiting on auth endpoints | Prevent brute-force | 5 attempts/min/IP | MISSING |
| NFR-005 | Maintainability | Code should be modular and tested | Long-term maintenance | 80% coverage target | MISSING |
| NFR-006 | Reliability | Delivery app should handle offline gracefully | Mobile network issues | Offline fallback for core features | PARTIAL |