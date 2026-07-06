# Open Questions and Assumptions

## Assumptions
| ID | Assumption | Reason | Risk |
|---|---|---|---|
| A-001 | Backend API exists on port 4000/5000 | Delivery app references it | Delivery app won't work without it |
| A-002 | OSRM API is free and available | No API key configured | May be rate-limited |
| A-003 | VS Code extension is loaded in a development host | Standard for extensions | No production deployment config |

## Open Questions
- What AI validation API is configured via `apiUrl`/`apiKey`?
- Is there a backend server for the delivery app?
- Should the VS Code extension be published to the marketplace?