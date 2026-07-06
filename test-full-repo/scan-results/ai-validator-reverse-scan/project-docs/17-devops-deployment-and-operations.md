# DevOps, Deployment, and Operations

## Environments
- **Local development**: VS Code extension loaded in development host; delivery app on localhost:3001
- **Production (Delivery App)**: Netlify deployment from `build/` directory

## Current CI/CD
- No GitHub Actions
- No Docker
- Netlify config exists: `netlify.toml` (Node 18, SPA redirects)

## Missing
- ❌ No CI pipeline for linting or type checking
- ❌ No automated test runner
- ❌ No deployment workflow for the VS Code extension
- ❌ No Dockerfile
- ❌ No staging environment configuration

## Recommendations
1. Add GitHub Actions with lint → typecheck → test → build
2. Add `.vsix` packaging for VS Code extension
3. Add staging branch for delivery app
4. Add automated deployment for delivery app to Netlify staging