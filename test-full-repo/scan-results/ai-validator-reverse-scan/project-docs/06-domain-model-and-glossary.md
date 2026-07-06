# Domain Model and Glossary

## AI Validator Entities
| Entity | Purpose | Key Fields |
|---|---|---|
| Issue | A problem found in code | id, severity, message, range, suggestedFix, confidence, source |
| Diagnostic | VS Code representation of an Issue | range, severity, message, source, code |
| DiffResult | Lines added/removed/modified | added[], removed[], modified[] |
| PendingDiff | Inline diff state for a file | uri, changes[], originalContent |

## Delivery App Entities
| Entity | Purpose | Key Fields |
|---|---|---|
| User | Delivery personnel | email, name, role, token |
| Order | Delivery order | orderNumber, status, pickup/delivery locations, items, amounts |
| Payment | Payment to seller | amount, status, sellerId |
| Route | Navigation waypoints | start, end, waypoints[], distance, duration |

## State Transitions
- **Order**: ready_for_pickup → accepted → picked_up → in-transit → delivered
- **Auth**: unauthenticated → authenticated (token stored) → logged out (cleared)
- **Camera**: idle → scanning → detected → processing → stopped

## Glossary
- **Inline Diff**: Visual decoration in the editor showing original vs suggested code
- **Incremental Validation**: Only re-validating changed lines since last check
- **OSRM**: Open Source Routing Machine — free driving directions API
- **Signed URL**: Not applicable (no file storage in this project)