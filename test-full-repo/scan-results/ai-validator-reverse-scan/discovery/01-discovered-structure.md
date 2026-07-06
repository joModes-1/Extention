# Phase 1: Project Structure & Tech Stack

## Project Type
Single-project (not a monorepo) — a VS Code extension project named "AI Validator" with an embedded React delivery dashboard app.

## Folder Layout
```
test-full-repo/
├── config/           # ConfigurationManager.ts — VS Code settings manager
├── delivery/         # React CRA app — "Ujii Delivery" delivery personnel app
├── diagnostics/     # DiagnosticsManager.ts (+ new.ts empty + newtestfil.js system monitor)
├── incremental/     # Diff analyzer + incremental validator + tests
├── panel/           # ValidationPanel.ts (+ 3 duplicate test files + test.php)
├── providers/       # CodeAction, FixCodeAction, FixCodeLens, Hover, InlineCodeLens, InlineDiff providers
├── scan-results/    # Output folder (this)
├── testnew.js       # Test validator script with intentional bugs
└── .villa-task.md   # Task description file (to be deleted after completion)
```

## Tech Stack
- **Runtime**: Node.js
- **Language**: TypeScript, JavaScript
- **Framework (VS Code)**: VS Code Extension API
- **Framework (Delivery App)**: React 18, Create React App
- **Libraries**: `leaflet` + `react-leaflet` (maps), `leaflet-routing-machine`, `qr-scanner`, `axios`, `diff` (npm), `react-router-dom`, `react-hot-toast`
- **Build**: react-scripts 5.0.1 (for delivery app)
- **Testing**: Jest (via react-scripts)

## CI/CD
- No `.github/workflows/` directory found
- No Dockerfile found
- No `turbo.json` or `pnpm-workspace.yaml`
- Delivery app has `netlify.toml` for Netlify deployment

## Available Scripts (delivery app)
- `npm start` — starts dev server on port 3001 (via proxy to port 5000/4000)
- `npm build` — production build
- `npm test` — runs react-scripts test
- `npm run clean-build` — Unix-only `rm -rf build/ && npm run build`

## Environment Variables
Documented in `delivery/.env.example`:
- `REACT_APP_API_BASE_URL` — backend API base URL (default: localhost:4000)
- `REACT_APP_MAIN_APP_URL` — main app URL (default: localhost:3000)
- `REACT_APP_APP_NAME` — app name
- `REACT_APP_VERSION` — version
- `REACT_APP_ENABLE_CAMERA` — camera toggle

## Flagged Issues
- **No `.env.example` in project root** — undocumented env vars (P2)
- **No CI pipeline** — no GitHub Actions, no lint/typecheck/test gates (P2)
- **No package.json at project root** — missing workspace/discovery commands (P2)
- **`clean-build` script uses Unix command** — fails on Windows (P2)
- **Duplicate TypeScript files** — panel/test.ts, test2.ts, test3.ts are identical copies of ConfigurationManager (P2 dead code)