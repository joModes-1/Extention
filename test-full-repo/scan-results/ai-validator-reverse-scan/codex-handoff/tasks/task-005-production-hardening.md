# task-005-production-hardening: Production Hardening

## Goal
Add rate limiting, security headers, and production hardening.

## Sub-tasks

### 1. Add rate limiting
- **Implement**: Rate limiting on login endpoint (5 attempts per minute per IP)
- **Files**: Backend (external — document requirement)

### 2. Add security headers
- **Implement**: CORS, CSP, XSS protection headers
- **Document**: Required headers for production deployment

### 3. Add structured logging
- **Fix**: Replace `console.log` with structured logger throughout
- **Files**: All delivery app files

### 4. Add environment variable validation
- **Fix**: Validate all required env vars at startup
- **Document**: Required env vars for both apps

## Dependencies
task-001-security-fixes, task-004-add-tests

## Acceptance
- Rate limiting implemented
- Security headers documented
- Production checklist passes