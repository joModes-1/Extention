# Codex Project Context

The system consists of:
1. **AI Validator VS Code Extension** — Provides AI-powered code validation with inline diagnostics, quick-fix actions, incremental validation, inline diff previews, and a results webview panel.
2. **Ujii Delivery App** — React SPA for delivery personnel to scan QR codes, manage deliveries, navigate with routing, and process payments.

Stack: TypeScript, VS Code Extension API, React 18, Leaflet, OSRM, QR Scanner, Axios.

Security issues found:
- Hardcoded DB credentials in test.php
- SQL injection in test.php
- Client-side only auth for protected routes
- No rate limiting, MFA, or security headers

Code quality issues:
- 3 duplicate ConfigurationManager files
- Typo "return actionses"
- Duplicate methods
- Empty dead file

Test gaps:
- 8 of 9 modules have zero tests
- No E2E test for delivery workflow