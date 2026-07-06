# AGENTS.md — AI Validator + Ujii Delivery App

## Project Overview
This is a VS Code extension for AI-powered code validation and a React SPA for delivery management. The scan has identified P0 security issues, missing tests, dead code, and code quality problems.

## Run Commands
```bash
# Delivery app
cd delivery
cp .env.example .env
npm install
npm start       # Dev server on port 3001
npm test        # Run tests
npm run build   # Production build

# Incremental validator tests
npx jest        # Run existing diffAnalyzer tests
```

## Security Rules
- Never hardcode secrets in source code (P0 violation found)
- Never rely on client-side auth only (P0 violation found)
- Never use SQL injection patterns (P0 violation found)
- Add tests alongside all fixes
- Remove dead/duplicate code when found

## Definition of Done
- P0 security findings resolved
- Tests pass for modified modules
- No dead/duplicate code introduced
- Documentation updated