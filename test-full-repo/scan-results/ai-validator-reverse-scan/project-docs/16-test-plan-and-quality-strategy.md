# Test Plan and Quality Strategy

## Strategy
Write tests alongside fixes. Target 80% coverage for core modules. Add E2E test for delivery workflow.

| Test ID | Requirement | Scenario | Expected | Priority |
|---|---|---|---|---|
| TC-CONFIG-001 | FR-001 | Configuration get/set | Values persist and retrieve correctly | P0 |
| TC-DIAG-001 | FR-002 | Diagnostic creation | Correct range/severity/message | P0 |
| TC-ACTION-001 | FR-003 | Quick-fix actions | Fix replaces code correctly | P0 |
| TC-DIFF-001 | FR-004 | Diff analysis | Added/removed/modified correctly | P0 |
| TC-SEC-001 | SEC-001 | Hardcoded secrets | No secrets in source | P0 |
| TC-SEC-002 | SEC-002 | Server-side auth | Unauthenticated requests rejected | P0 |
| TC-AUTH-001 | FR-006 | Delivery login | Valid credentials get token | P1 |
| TC-SCAN-001 | FR-007 | QR scanning | Valid QR processes order | P1 |
| TC-MAP-001 | FR-008 | Map display | Markers render correctly | P1 |