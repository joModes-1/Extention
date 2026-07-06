# API Specification

## API Design Principles
- The backend API is external to this repository
- Base URL: `http://localhost:4000/api` (configurable via `REACT_APP_API_BASE_URL`)
- Auth: Bearer token in `Authorization` header
- Error shape varies by endpoint

## Consumed Endpoints
| Method | Path | Purpose | Auth | Response Shape |
|---|---|---|---|---|
| POST | `/delivery/login` | Login | None | `{ token, user }` |
| GET | `/delivery/stats` | Dashboard stats | Bearer | Object with delivery counts |
| GET | `/delivery/recent-orders` | Recent orders | Bearer | Array of orders |
| POST | `/delivery/scan-order` | Process QR code | Bearer | `{ success, order }` |
| GET | `/delivery/order/:orderId` | Order details | Bearer | `{ order }` |
| POST | `/delivery/mark-delivered` | Mark delivered | Bearer | `{ success }` |
| POST | `/delivery/process-payment` | Process payment | Bearer | `{ success }` |
| GET | `/driver/available-orders` | Available orders | None | `{ orders }` |
| POST | `/driver/accept-delivery` | Accept order | None | `{ success }` |

## Pending Issues
- **Not versioned** — no `/api/v1` prefix
- **No error standardization** — error shapes may vary by endpoint
- **No pagination** — list endpoints may return all data at once