# task-001-security-fixes: Security Fixes

## Goal
Fix all P0 security findings found in the scan.

## Sub-tasks

### 1. Remove hardcoded credentials
- **File**: `panel/test.php`
- **Lines**: 13, 21
- **Fix**: Replace `$DB_PASSWORD = "root123"` with environment variable usage. Replace inline credentials in `PDO()` constructor.
- **Verification**: grep for "root123" returns no matches.

### 2. Fix SQL injection
- **File**: `panel/test.php`
- **Line**: 41
- **Fix**: Replace string interpolation `"SELECT * FROM users WHERE email = '$email'"` with PDO prepared statement: `$stmt = $db->prepare("SELECT * FROM users WHERE email = :email")`
- **Verification**: No raw user input in SQL queries.

### 3. Add server-side auth verification
- **File**: `delivery/src/components/ProtectedRoute.js`
- **Fix**: On mount, verify JWT token with backend API (e.g., GET `/delivery/profile`). Only render children if token is valid.
- **Verification**: Setting fake localStorage token should redirect to login.

## Dependencies
None.

## Acceptance
All P0 security findings resolved, verified by security audit.