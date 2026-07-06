# UI/UX Specification

## Principles
Mobile-first responsive design for delivery app. Desktop-first for VS Code extension (within VS Code itself).

## Delivery App Screens
| Screen | Route | Purpose | Key APIs |
|---|---|---|---|
| Login | `/login` | Auth | POST `/delivery/login` |
| Dashboard | `/` | Stats + navigation | GET `/delivery/stats`, `/recent-orders` |
| Scanner | `/scanner` | QR code scanning | POST `/delivery/scan-order` |
| Map | `/map` | Delivery management | GET `/driver/available-orders` |
| Order Details | `/order/:orderId` | Order + payment | GET `/delivery/order/:orderId` |

## UI States
- **Loading**: Spinner components throughout
- **Error**: Red alert boxes with retry buttons
- **Empty**: Descriptive "No orders" or "No data" messages
- **Scanning**: Full-screen overlay during QR processing

## Key Components
- Button, Input, Select (native HTML)
- StatusBadge, Map markers, QR scanner frame
- Loading spinner, ErrorAlert, EmptyState