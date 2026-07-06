# Phase 3: Authentication & Authorization

## Delivery App Authentication
- **Mechanism**: JWT-based, stored in localStorage as `delivery_token`
- **Login flow**: POST to `/api/delivery/login` with email/password → receives JWT token + user object
- **Auth state**: Managed via React Context (`AuthContext.js`)
- **API auth**: Axios interceptor adds `Authorization: Bearer {token}` header
- **Route protection**: `ProtectedRoute.js` — client-side only check of `isAuthenticated` boolean
- **No server-side auth guard** on any frontend route

## VS Code Extension
- **No authentication** for the VS Code extension itself
- `ConfigurationManager.isConfigured()` checks if `apiKey` is set in VS Code settings — this implies an external API is called with the key, but no actual auth enforcement exists in the code

## Roles
- **Delivery personnel**: `role: 'delivery'` — only role mentioned in the delivery app
- **Admin**: Can manage delivery personnel accounts

## Flagged Issues
### [P0] SEC-001 — Client-side only route protection
- **File**: `delivery/src/components/ProtectedRoute.js:30-33`
- **Category**: Security
- **Finding**: ProtectedRoute only checks `isAuthenticated` boolean on the client side. There is no server-side token verification or role check.
- **Impact**: Any user can access protected routes by manipulating localStorage or bypassing the check entirely.
- **Fix**: Verify JWT token with the backend on each protected route render.

### [P1] SEC-013 — No rate limiting on login
- **File**: `delivery/src/pages/Login.js`
- **Category**: Security
- **Finding**: Login form has no rate limiting, CAPTCHA, or brute-force protection.
- **Impact**: Enables credential stuffing attacks against delivery personnel accounts.
- **Fix**: Add rate limiting on the backend login endpoint.

### [P1] SEC-017 — No MFA for privileged roles
- **Category**: Security
- **Finding**: No MFA mechanism exists anywhere in the codebase.
- **Impact**: Credential theft of one delivery account compromises the delivery system.
- **Fix**: Implement MFA or integrate with an auth provider that supports it.