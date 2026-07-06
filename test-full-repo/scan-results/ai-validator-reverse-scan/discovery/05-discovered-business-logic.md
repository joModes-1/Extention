# Phase 5: Business Logic & Domain Services

## VS Code Extension — Core Logic

### `ConfigurationManager.ts`
- Reads/writes VS Code workspace configuration for `aiValidator` namespace
- Manages: `apiUrl`, `apiKey`, `privacyMode`, `autoValidate`, `debounceDelay`, `maxIssues`, `autoFixEnabled`
- `isConfigured()`: returns true if `apiKey` is non-empty

### `DiagnosticsManager.ts`
- Creates VS Code diagnostic entries from `Issue` objects
- Maps severity: critical/major → Error, minor → Warning, info → Information
- Handles both 0-based (VS Code) and 1-based (validators) line/column numbering
- Supports incremental diagnostic add/remove/clear
- **Flaw**: `dispose()` method is defined twice (duplicate code)

### `DiffAnalyzer.ts`
- Computes diff between original and new file content using `diff` library
- Returns added, removed, and modified lines with line numbers
- Detects modified lines as consecutive removed+added pairs at same position
- Merges overlapping/adjacent ranges
- `getLinesToValidate()`: Returns changed lines plus context lines for re-validation

### `IncrementalValidator.ts`
- Manages incremental validation cache (Map with 1-minute TTL)
- Uses `DiffAnalyzer` to compute changed lines
- Falls back to full validation if changes exceed `maxChangedLines` (default 1000)
- Merges new validation results with cached results for unchanged portions
- Updates VS Code diagnostics collection

### `CodeActionProvider.ts`
- Provides quick-fix, dismiss, and suppress-rule actions for diagnostics
- Creates `WorkspaceEdit` for fix actions with line-number adjustment

### `FixCodeActionProvider.ts`
- Enhanced quick-fix with accept/reject/apply-all actions
- **Flaw**: LINE 117 has `return actionses;` (typo, should be `actions`)

### `InlineDiffProvider.ts`
- Windsurf/Cursor-style inline diff decorations
- Uses WorkspaceEdit for atomic multi-line replacements
- Stores original content for revert
- **Flaw**: `computeCharacterDiff()` method repeated 3 times

## Delivery App — Core Logic

### Auth Flow (`AuthContext.js`)
- On mount: restore user from localStorage if token exists
- Login: POST to `/delivery/login`, store token + user in localStorage
- Logout: clear localStorage (no server-side logout)
- API interceptor: add Bearer token to every request

### QR Scanner Flow (`Scanner.js`)
- Start camera → scan QR code → detect format (SELLER/BUYER/ORDER)
- Seller QR: confirm pickup → navigate to map
- Buyer QR: confirm delivery → navigate to map
- Fallback: manual QR code entry
- Rate limit: 2 seconds between duplicate scans
- Auto-retry: 2 retries for network errors

### Delivery Flow (`DeliveryMap.js`)
- Fetch available orders from API (fallback to mock data)
- Accept delivery → show route to pickup
- Scan seller QR → mark as picked up
- Navigate to delivery location
- Scan buyer QR → mark as delivered
- Route optimization: OSRM API with straight-line fallback

### Payment Flow (`OrderDetails.js`)
- Process payment BEFORE marking delivered
- POST to `/delivery/process-payment` with orderId, sellerId, amount
- On payment success, POST to `/delivery/mark-delivered`
- **State machine**: in-transit → (payment processed) → delivered

## Business Rules Found in Code
- Only orders with status `in-transit` can be marked delivered (OrderDetails.js:314)
- QR code formats: `SELLER_{id}_ORDER_{id}`, `BUYER_{id}_ORDER_{id}`, `ORDER_{id}`
- Email validation: regex `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`
- QR code validation: regex `/^(SELLER|BUYER|ORDER)_([A-Za-z0-9_-]+)/`

## Flagged Issues
### [P1] LOGIC-003 — Missing side effects
- **Finding**: When a delivery is marked as delivered, no notification is sent to the buyer/seller. The system has no notification mechanism implemented.

### [P2] LOGIC-006 — Dead code
- **Finding**: `diagnostics/new.ts` is an empty file; `panel/test.ts`, `test2.ts`, `test3.ts` are exact duplicates of `config/ConfigurationManager.ts`; `unusedFunction()` in `test.php` is never called.

### [P2] LOGIC-007 — Magic numbers
- **Finding**: Scanner.js uses hardcoded 2000ms rate-limit interval, 10000ms API timeout, 2 retry attempts — none extracted to named constants.