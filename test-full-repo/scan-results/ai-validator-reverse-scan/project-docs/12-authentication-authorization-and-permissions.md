# Authentication, Authorization, and Permissions

## Authentication
- **Mechanism**: JWT tokens stored in localStorage
- **Token key**: `delivery_token`
- **API transmission**: `Authorization: Bearer {token}` header via axios interceptor
- **Login flow**: Email/password → POST `/delivery/login` → receive JWT + user

## Authorization
- **Client-side only**: ProtectedRoute checks `isAuthenticated` boolean from context
- **No server-side verification**: Frontend trusts localStorage token without backend validation
- **Role check**: Only `role: 'delivery'` is referenced — no granular permission model

## Session Strategy
- Token persisted in localStorage indefinitely
- No refresh token mechanism
- Logout clears localStorage only (no server-side invalidation)

## Key Flaw
Protected routes rely solely on client-side React state. Anyone can access `/dashboard`, `/scanner`, `/map`, or `/order/:id` by setting `localStorage.setItem('delivery_token', 'fake')` and reloading. The frontend will show empty data, but the route is accessible.

## Recommendation
- Add token verification with the backend on each protected route
- Implement refresh token rotation
- Add server-side session validation middleware