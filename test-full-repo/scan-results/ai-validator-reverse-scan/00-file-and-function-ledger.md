# File and Function Ledger — AI Validator VS Code Extension

## Purpose

This ledger inventories every non-vendored source, config, script, test, and UI file in the project. Every function-like unit is recorded with its signature, side effects, DB/API/env dependencies, test coverage, and flaws found.

---

## Root-Level Files

### /testnew.js
- **Purpose**: Test validator script with intentional bugs for validation testing
- **Imports**: `fs`, `path`, `axios`, `os`
- **Exports**: `UserService`, `fetchUsers`, `processUsers`
- **Classification**: Test behavior / intentionally flawed code

| Function | Signature | Notes | Flaws |
|---|---|---|---|
| `formatUser(user)` | `(user) => object | null` | Returns formatted user | Fallback `Math.random()` for ID |
| `fetchUsers()` | `async () => User[]` | Fetches from JSONPlaceholder | Error swallowed (LINE 29) |
| `filterActiveUsers(users)` | `(users) => User[]` | Filters active | Duplicate logic |
| `filterInactiveUsers(users)` | `(users) => User[]` | Filters inactive | Duplicate logic |
| `UserService.loadUsers()` | `async () => void` | Loads and maps users | No error handling |
| `UserService.getUserById(id)` | `(id) => User | undefined` | Finds user | Strict equality risk |
| `UserService.addUser(user)` | `(user) => void` | Pushes to array | No validation |
| `UserService.removeUser(id)` | `(id) => void` | Filters out | No validation |
| `processUsers(users)` | `(users) => User[]` | Valid-emails filter | Nested complexity, duplicate |
| `processUsersDuplicate(users)` | `(users) => User[]` | Same logic | Duplicate (P2) |
| `main()` | `async () => void` | Main execution | Undefined var `totalUsers` (L118), global mutation |

---

## delivery/ Directory (React CRA Delivery App)

### `delivery/package.json`
- **Purpose**: React app config for Ujii Delivery App
- **Dependencies**: React 18, Leaflet, react-router-dom, qr-scanner, axios
- **Scripts**: start, build, test, eject, clean-build
- **Flaws**: `clean-build` uses Unix `rm -rf` — will fail on Windows

### `delivery/.env.example`
- **Vars**: `REACT_APP_API_BASE_URL`, `REACT_APP_MAIN_APP_URL`, `REACT_APP_APP_NAME`, `REACT_APP_VERSION`, `REACT_APP_ENABLE_CAMERA`

### `delivery/src/App.js`
- **Purpose**: Main app with React Router routing
- **Routes**: `/login` (public), `/` (protected Dashboard), `/scanner`, `/map`, `/order/:orderId`, catch-all

### `delivery/src/context/AuthContext.js`
- **Purpose**: Auth state with JWT tokens
- **Functions**: `useAuth()` (hook), `login` (POST /delivery/login), `logout` (clears storage)
- **Flaws**: TODO at LINE 99 for OTP; no server-side logout; token restoration relies on localStorage

### `delivery/src/components/ProtectedRoute.js`
- **Purpose**: Client-side auth guard — redirects to login if not authenticated
- **Flaws**: P0 — client-side only, no server verification

### `delivery/src/components/Header.js`
- **Purpose**: Navigation header

### `delivery/src/components/DeliveryMap.js`
- **Purpose**: Leaflet map with order pickups/deliveries; ~960 lines
- **Flaws**: Hardcoded mock data fallback; window global pollution (LINE 440-441)

### `delivery/src/components/MapWithRouting.js`
- **Purpose**: Validates waypoints for routing

### `delivery/src/components/RoutingControl.js`
- **Purpose**: OSRM routing with fallback

### `delivery/src/pages/Login.js`
- **Purpose**: Login form with email validation

### `delivery/src/pages/Dashboard.js`
- **Purpose**: Delivery stats dashboard

### `delivery/src/pages/MapPage.js`
- **Purpose**: ErrorBoundary wrapper for DeliveryMap

### `delivery/src/pages/OrderDetails.js`
- **Purpose**: Order detail with mark-delivered flow

### `delivery/src/pages/Scanner.js`
- **Purpose**: QR scanner with manual entry fallback

### `delivery/src/pages/Scanner.css`, `Login.css`, `Dashboard.css`, `OrderDetails.css`, `DeliveryMap.css`
- **Purpose**: CSS styling for respective components
## config/ Directory

### `config/ConfigurationManager.ts`
- **Purpose**: VS Code configuration manager for `aiValidator` settings
- **Functions**: `get<T>()`, `update<T>()`, `getAll()`, `isConfigured()`
- **Flaws**: Trailing orphaned code block (LINE 43-63) pasted from CodeActionProvider

## diagnostics/ Directory

### `diagnostics/DiagnosticsManager.ts`
- **Purpose**: Manages VS Code diagnostics
- **Functions**: `setDiagnostics()`, `createDiagnostic()`, `mapSeverity()`, `getDiagnostics()`, `getDiagnosticAtPosition()`, `removeDiagnostic()`, `clearDiagnostics()`, `clear()`, `dispose()`
- **Flaws**: `dispose()` defined TWICE (L139-141, L144-146); import from ../types/shared may not exist

### `diagnostics/new.ts`
- **Purpose**: Empty file — dead code (P2)

### `diagnostics/newtestfil.js`
- **Purpose**: Express WebSocket system monitor (Villa Conductor)
- **Flaws**: Shell command injection via `exec`; unstructured logs; no input validation

## panel/ Directory

### `panel/ValidationPanel.ts`
- **Purpose**: VS Code WebviewPanel for AI Validator results
- **Flaws**: Trailing orphaned code at LINE 136 (ConfigurationManager fragment)

### `panel/test.php`
- **Flaws**: Hardcoded DB password `root123` (P0), SQL injection (P0), duplicate functions (P2), dead code (P2), undefined variable (P1)

### `panel/test.ts`, `test2.ts`, `test3.ts`
- **Flaws**: THREE EXACT DUPLICATES of `config/ConfigurationManager.ts` (P2 - dead code)

## providers/ Directory

### `providers/CodeActionProvider.ts`
- **Flaws**: Trailing orphaned ConfigurationManager fragment at LINE 136-176

### `providers/FixCodeActionProvider.ts`
- **Flaws**: LINE 117: `return actionses;` — typo (P1)

### `providers/InlineDiffProvider.ts`
- **Flaws**: `computeCharacterDiff()` defined THREE TIMES (L296-303)

## incremental/ Directory

### `incremental/diffAnalyzer.ts`
- **Functions**: `computeDiff()`, `detectModifiedLines()`, `mergeOverlappingRanges()`, `getLinesToValidate()`

### `incremental/incrementalValidator.ts`
- **Functions**: `validateIncremental()`, `validateLines()`, `mergeValidationResults()`, `updateDiagnostics()`, `mapSeverity()`, `computeHash()`, `clearCache()`, `getCacheStats()`

### `incremental/__tests__/diffAnalyzer.test.ts`
- **Purpose**: 9 test cases for DiffAnalyzer

---

## External/Cloned Repo Assessment
No cloned open-source repos found. All code is host-owned.

**Unscanned areas**: None — all 30 source files inventoried.