# Product Requirements Document

## AI Validator — Core Requirements
1. Validate code using AI-powered analysis (external API)
2. Show diagnostics inline in VS Code editor
3. Provide quick-fix, dismiss, and suppress-rule actions
4. Show inline diff previews for suggested fixes
5. Support incremental validation (only re-validate changed lines)
6. Display validation results in a webview panel

## Delivery App — Core Requirements
1. Delivery personnel login with JWT auth
2. Dashboard with delivery statistics and recent orders
3. QR code scanning for pickup/delivery confirmation
4. Map-based delivery management with routing
5. Order details view with mark-as-delivered flow
6. Payment processing on delivery completion

## User Stories
| ID | Story | Priority | Status |
|---|---|---|---|
| US-001 | As a developer, I want AI-powered code validation inline | P0 | PARTIAL |
| US-002 | As a developer, I want to accept/reject suggested fixes | P0 | IMPLEMENTED |
| US-003 | As a delivery person, I want to log in securely | P0 | PARTIAL |
| US-004 | As a delivery person, I want to scan QR codes | P0 | IMPLEMENTED |
| US-005 | As a delivery person, I want map navigation | P0 | IMPLEMENTED |
| US-006 | As a delivery person, I want to process payments | P0 | PARTIAL |

## Business Rules
- QR code format: `SELLER/BUYER/ORDER_{id}` with specific format
- Payment processed BEFORE marking order delivered
- Only `in-transit` orders can be marked delivered
- 2-second rate limit on duplicate QR scans
- 2 retries for network errors on QR processing

## Edge Cases
- Duplicate QR scan within 2 seconds (ignored)
- API failure falls back to mock data (DeliveryMap)
- Camera not available falls back to manual QR entry
- Network timeout retries QR processing