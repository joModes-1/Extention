# Phase 4: API Endpoints

## Discovery Note
There are **no backend controller files** in this repository. The project is a VS Code extension with a React frontend app. The API endpoints listed below are consumed by the delivery React app but **not implemented in this repo** — they correspond to an external backend (referenced in `test-delivery-app.md` as running on port 4000/5000).

## Referenced API Endpoints (Consumed, Not Hosted)

| Method | Path | Purpose | Guard | Found In |
|---|---|---|---|---|
| POST | `/api/delivery/login` | Login delivery personnel | None visible | AuthContext.js:100 |
| GET | `/api/delivery/profile` | Get delivery profile | Auth header | test-delivery-app.md |
| GET | `/api/delivery/stats` | Delivery statistics | Auth header | Dashboard.js:32 |
| GET | `/api/delivery/recent-orders` | Recent orders | Auth header | Dashboard.js:33 |
| POST | `/api/delivery/scan-order` | Process scanned QR code | Auth header | Scanner.js:203 |
| GET | `/api/delivery/order/:orderId` | Get order details | Auth header | OrderDetails.js:32 |
| POST | `/api/delivery/mark-delivered` | Mark order delivered | Auth header | OrderDetails.js:79 |
| POST | `/api/delivery/process-payment` | Process payment to seller | Auth header | OrderDetails.js:124 |
| GET | `/api/driver/available-orders` | Available deliveries | None visible | DeliveryMap.js:248 |
| POST | `/api/driver/accept-delivery` | Accept a delivery | None visible | DeliveryMap.js:366 |

## Flagged Issues
### [P1] API-004 — List endpoints without pagination handling
- **Finding**: Dashboard calls `/delivery/recent-orders` and `/delivery/stats` without pagination parameters. If the backend returns many orders, the frontend has no pagination handling.
- **Fix**: Add pagination support in the API call and UI.

### [P1] API-001 — No input validation DTOs
- **Finding**: All API calls pass raw JavaScript objects without schema validation on the frontend (though the Scanner has some format validation for QR codes).
- **Impact**: Backend must handle all validation; frontend may send malformed data.
- **Fix**: Add frontend validation schemas for API calls.

### [P2] API-008 — No OpenAPI documentation
- **Finding**: No Swagger/OpenAPI docs exist for any consumed API.
- **Fix**: Document the API contract with OpenAPI.