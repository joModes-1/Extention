# Database Design

## No Database Used
This project uses no database. All persistent state is stored via:

1. **VS Code Workspace Configuration** — `aiValidator.*` settings namespace
2. **Browser localStorage** — delivery app tokens, user data, location

## localStorage Schema (Delivery App)
| Key | Value Type | Purpose |
|---|---|---|
| `delivery_token` | string (JWT) | Auth token |
| `delivery_user` | JSON object | User profile data |
| `deliveryUserLocation` | JSON object | Cached GPS location |
| `lastScannedOrder` | JSON object | Most recent QR scan result |

## VS Code Configuration Schema
| Key | Type | Default | Purpose |
|---|---|---|---|
| `aiValidator.apiUrl` | string | - | AI validation API endpoint |
| `aiValidator.apiKey` | string | - | API authentication key |
| `aiValidator.privacyMode` | boolean | false | Hide sensitive data |
| `aiValidator.autoValidate` | boolean | true | Auto-validate on save |
| `aiValidator.debounceDelay` | number | 500 | Debounce ms |
| `aiValidator.maxIssues` | number | 100 | Max diagnostics per file |
| `aiValidator.autoFixEnabled` | boolean | false | Auto-apply fixes |