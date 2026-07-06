# Cleaned SRS

## Scope
This document covers the AI Validator VS Code extension and the Ujii Delivery React web app.

## Definitions
- **Diagnostic**: VS Code editor annotation showing an issue in code
- **Inline Diff**: Visual decoration showing original → suggested change directly in the editor
- **Incremental Validation**: Only validating changed lines of code since last check
- **Tenant Scope**: Company-level data isolation in the delivery app

## Functional Requirements
| ID | Requirement | Priority | Status |
|---|---|---|---|
| FR-001 | Configuration management for AI Validator settings | P0 | IMPLEMENTED |
| FR-002 | Create VS Code diagnostics from issues | P0 | IMPLEMENTED |
| FR-003 | Provide quick-fix code actions | P0 | IMPLEMENTED |
| FR-004 | Incremental validation with diff analysis | P0 | IMPLEMENTED |
| FR-005 | Inline diff preview (Windsurf-style) | P0 | IMPLEMENTED |
| FR-006 | Delivery personnel login with JWT | P0 | PARTIAL |
| FR-007 | QR code scanning for pickup/delivery | P0 | IMPLEMENTED |
| FR-008 | Map-based delivery management | P0 | IMPLEMENTED |
| FR-009 | Payment processing on delivery | P0 | PARTIAL |
| FR-010 | Server-side auth verification | P0 | MISSING |

## Security Requirements
| ID | Requirement | Priority | Status |
|---|---|---|---|
| SEC-001 | No hardcoded secrets in source code | P0 | MISSING |
| SEC-002 | Server-side auth on all protected routes | P0 | MISSING |
| SEC-003 | Rate limiting on auth endpoints | P1 | MISSING |
| SEC-004 | Security headers (CORS, CSP) | P1 | MISSING |