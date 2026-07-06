# Phase 6: Frontend Routes & Components

## Route Tree (Delivery App)
| URL | Page Component | Auth | Purpose |
|---|---|---|---|
| `/login` | `Login.js` | Public | Delivery personnel login |
| `/` | `Dashboard.js` | Protected | Stats, recent orders, navigation |
| `/scanner` | `Scanner.js` | Protected | QR code scanning |
| `/map` | `MapPage.js` | Protected | Leaflet delivery map |
| `/order/:orderId` | `OrderDetails.js` | Protected | Order detail + mark delivered |
| `*` | `NotFound` | Smart redirect | Redirects to dashboard or login |

## Auth Protection
- **Client-side only** via `ProtectedRoute.js` — checks `isAuthenticated` boolean
- No server-side verification on route access
- Token stored in localStorage — vulnerable to XSS

## Data Fetching by Page
| Page | API Calls | Loading State | Error State | Empty State |
|---|---|---|---|---|
| Login | POST `/delivery/login` | Spinner on button | Red alert box | N/A |
| Dashboard | GET `/delivery/stats`, `/delivery/recent-orders` | Full-page spinner | Error with retry button | "No recent orders" |
| Scanner | POST `/delivery/scan-order` | Full-screen overlay | Alert with retry | N/A |
| Map | GET `/driver/available-orders` | Map-area spinner | Uses mock data fallback | "No orders available" |
| OrderDetails | GET `/delivery/order/:orderId`, POST `/delivery/mark-delivered`, POST `/delivery/process-payment` | Spinner | Error with back button | N/A |

## Form Validation
- **Login**: Email format regex, required fields
- **Scanner Manual Entry**: QR code format regex, visual invalid indication
- **No form validation library** — plain state checks

## Key Components
| Component | File | Purpose |
|---|---|---|
| `Header` | Header.js | Navigation bar with user info + logout |
| `ProtectedRoute` | ProtectedRoute.js | Auth guard wrapper |
| `DeliveryMap` | DeliveryMap.js | Leaflet map + order markers |
| `MapWithRouting` | MapWithRouting.js | Route validation |
| `RoutingControl` | RoutingControl.js | OSRM routing with fallback |
| `ErrorBoundary` | MapPage.js | Catches map render errors |

## Flagged Issues
### [P0] SEC-002 — Client-side auth only
- **File**: `delivery/src/components/ProtectedRoute.js:30-33`
- **Finding**: All protected routes rely solely on client-side `isAuthenticated` check
- **Fix**: Verify JWT with backend on each route navigation

### [P1] UX-001 — No loading state on map initial load
- **File**: `delivery/src/components/DeliveryMap.js:523-530`
- **Finding**: Map shows loading state, but API failure silently falls back to mock data without user awareness

### [P1] UX-002 — Window global pollution
- **File**: `delivery/src/components/DeliveryMap.js:440-441`
- **Finding**: `markOrderAsPickedUp` and `markOrderAsDelivered` are set on `window` object for Scanner access — fragile global coupling

### [P2] UX-003 — No accessibility attributes
- **Finding**: Components don't use ARIA labels, roles, or semantic HTML beyond basic form labels