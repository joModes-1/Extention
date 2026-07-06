# task-004-add-tests: Add Test Coverage

## Goal
Add unit tests for all untested modules and E2E test for delivery workflow.

## Sub-tasks

### 1. ConfigurationManager tests
- **File**: `config/__tests__/ConfigurationManager.test.ts`
- **Test**: get/set/getAll/isConfigured methods

### 2. DiagnosticsManager tests
- **File**: `diagnostics/__tests__/DiagnosticsManager.test.ts`
- **Test**: setDiagnostics, createDiagnostic, mapSeverity, clear, dispose

### 3. Provider tests
- **Files**: `providers/__tests__/*.test.ts`
- **Test**: CodeAction creation, Hover content, InlineDiff decorations

### 4. UI component tests
- **Files**: `delivery/src/__tests__/*.test.js`
- **Test**: AuthContext, ProtectedRoute, Login form validation, Scanner QR parsing

### 5. E2E test
- **File**: `tests/e2e/delivery-workflow.test.js`
- **Test**: Login → view dashboard → navigate to scanner → manual QR entry → view order → mark delivered

## Dependencies
task-001-security-fixes

## Acceptance
- 80% coverage on core modules
- Delivery workflow E2E test passes