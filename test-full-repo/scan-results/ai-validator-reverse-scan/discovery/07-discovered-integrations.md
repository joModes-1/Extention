# Phase 7: External Integrations

## External Services Referenced (Not Implemented in This Repo)

### 1. Backend API (External Server)
- **Purpose**: Provides delivery management, authentication, order processing
- **Type**: REST API on ports 4000/5000
- **Reference**: `delivery/.env.example`, `delivery/test-delivery-app.md`
- **Consumed by**: All delivery app API calls via axios
- **Error handling**: Catches errors, displays messages, retries on network errors

### 2. OSRM (Open Source Routing Machine)
- **Purpose**: Driving directions between pickup and delivery locations
- **Call**: `https://router.project-osrm.org/route/v1/driving/{coords}`
- **Found in**: `RoutingControl.js:131`
- **Error handling**: Falls back to straight-line distance calculation
- **Timeout**: 8 seconds via AbortController
- **Flaw**: No API key or usage limits — public OSRM instance may throttle

### 3. Leaflet + OpenStreetMap Tiles
- **Purpose**: Map display
- **URL**: `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`
- **Found in**: `DeliveryMap.js:635`

### 4. Netlify (Deployment)
- **Purpose**: Static hosting for delivery app
- **Config**: `netlify.toml` — NODE_VERSION=18, publish=build, SPA redirects

### 5. Payment Processing (Referenced, Not Implemented)
- **Purpose**: Mobile money payments (MTN MoMo, Airtel Money)
- **Referenced in**: `test-delivery-app.md` and `README.md`
- **Not implemented**: No actual payment integration code exists

## Webhook Endpoints
- **None found** in this codebase (backend is external)

## Flagged Issues
### [P1] INT-001 — No retry for OSRM API
- **File**: `RoutingControl.js:131`
- **Finding**: OSRM API call has timeout but no retry logic on failure
- **Fix**: Add exponential backoff retry for OSRM routing

### [P1] INT-002 — No integration tests
- **Finding**: No tests exist for any external integration (API calls, OSRM, QR scanning)
- **Fix**: Add integration tests with mocked external services

### [P2] INT-003 — Hardcoded API URLs
- **File**: Multiple files (Dashboard.js:7, Scanner.js:9, etc.)
- **Finding**: Several files hardcode `API_BASE_URL` fallback as `http://localhost:4000/api` instead of always using the env variable
- **Fix**: Use env variable exclusively, remove hardcoded defaults