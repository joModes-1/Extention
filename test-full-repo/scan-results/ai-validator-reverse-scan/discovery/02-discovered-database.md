# Phase 2: Database Schema & Data Model

## No Database Found
This project does not use a database. There is no:
- `prisma/schema.prisma`
- Migration files
- Seed files
- Raw SQL files
- `.env` with `DATABASE_URL`

## Data Storage Mechanisms
1. **VS Code Extension State**: Uses `vscode.WorkspaceConfiguration` (via `ConfigurationManager`) to store settings like `apiUrl`, `apiKey`, `privacyMode`, `autoValidate`, `debounceDelay`, `maxIssues`, `autoFixEnabled`
2. **localStorage** (Delivery App): Stores auth tokens (`delivery_token`), user data (`delivery_user`), and location (`deliveryUserLocation`, `lastScannedOrder`)
3. **No database** — in-memory state only within the VS Code extension lifecycle

## Flagged Issues
- **Not applicable** — no database. The project is a VS Code extension, not a web backend.