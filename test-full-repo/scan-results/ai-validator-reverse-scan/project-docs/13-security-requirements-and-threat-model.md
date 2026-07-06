# Security Requirements and Threat Model

## Sensitive Assets
- JWT tokens (localStorage)
- Delivery person credentials
- Payment processing data (order amounts, seller IDs)
- Order/customer information

## Threat Table
| Threat | Impact | Likelihood | Current Mitigation | Status |
|---|---|---|---|---|
| XSS stealing JWT token | Account takeover | Medium | None — localStorage is XSS-accessible | MISSING |
| Brute-force login | Account compromise | Medium | None — no rate limiting | MISSING |
| Route access without auth | Data exposure | High | None — client-side check only | MISSING |
| SQL injection (test.php) | Data compromise | Low | N/A — test file | MISSING (FOUND) |
| Hardcoded credentials | Credential leak | Medium | None — root123 in source | MISSING (FOUND) |
| CSRF on API endpoints | Unauthorized actions | Medium | None — no CSRF tokens | MISSING |

## Secure Coding Rules (Required)
- ✅ Validate all inputs (Login regex, QR format)
- ❌ Never hardcode secrets (violated in test.php)
- ❌ Never rely on client-side auth only (violated in ProtectedRoute)
- ❌ Rate-limit sensitive endpoints (not implemented)
- ❌ Use security headers (not configured)
- ✅ Sanitize error messages (Login.js has XSS prevention)
- ❌ Hash passwords (not implemented — sent to external API)

## Security Acceptance Criteria
- All P0 findings must be resolved before any production deploy
- Server-side auth verification must be implemented
- Hardcoded credentials must be removed
- SQL injection vulnerabilities must be fixed