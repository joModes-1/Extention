# Requirements Matrix

| ID | Type | Requirement | Priority | Module | Task | Test |
|---|---|---|---|---|---|---|
| FR-001 | Functional | Configuration management | P0 | config/ | task-001 | TC-CONFIG-001 |
| FR-002 | Functional | VS Code diagnostics | P0 | diagnostics/ | task-001 | TC-DIAG-001 |
| FR-003 | Functional | Quick-fix code actions | P0 | providers/ | task-001 | TC-ACTION-001 |
| FR-004 | Functional | Incremental validation | P0 | incremental/ | task-001 | TC-DIFF-001 |
| FR-005 | Functional | Inline diff preview | P0 | providers/ | task-001 | TC-DIFF-002 |
| FR-006 | Functional | Delivery login | P0 | delivery/ | task-002 | TC-AUTH-001 |
| FR-007 | Functional | QR scanning | P0 | delivery/ | task-002 | TC-SCAN-001 |
| FR-008 | Functional | Map management | P0 | delivery/ | task-002 | TC-MAP-001 |
| SEC-001 | Security | No hardcoded secrets | P0 | panel/ | task-003 | TC-SEC-001 |
| SEC-002 | Security | Server-side auth | P0 | delivery/ | task-003 | TC-SEC-002 |
| SEC-003 | Security | Rate limiting | P1 | delivery/ | task-003 | TC-SEC-003 |