# Villa Code (AI Validator) - Project Context

> **Last Updated:** August 26, 2026  
> **Repository:** extension-upgrade (branch: extension-upgrade)  
> **Package Manager:** pnpm@10.0.0  
> **Node.js:** >=18.0.0  
> **Build System:** Turbo (monorepo orchestrator)

---

## 🎯 Project Overview

**Villa Code** (formerly AI Validator) is a **privacy-focused AI-powered code review platform**. It provides real-time code validation through IDE extensions (VS Code), a CLI tool, and a web dashboard.

### Core Value Proposition
- **Privacy-First**: Local-only mode, PII redaction, opt-in for third-party models
- **AI-Powered Validation**: Uses LLMs (OpenRouter/Anthropic/OpenAI) for deep code analysis
- **Multi-Platform**: VS Code extension, CLI tool, web dashboard
- **Credit-Based Billing**: Token-based credit system with BYOK (Bring Your Own Key) support

---

## 📁 Monorepo Structure

```
ai-validator/
├── apps/
│   ├── api/                    # Express.js API server (port 3000)
│   ├── worker/                 # Agenda.js background workers (MongoDB queue)
│   ├── dashboard/              # Next.js admin dashboard (port 3002)
│   └── cli/                    # Villa Code CLI (terminal assistant)
├── extensions/
│   └── vscode/                 # VS Code extension ("Villa Code")
├── packages/
│   ├── shared/                 # Shared types, utils, privacy, resilience
│   ├── validator-sdk/          # Validator plugin SDK & interfaces
│   └── validators/
│       └── code/               # Validator plugins
│           ├── eslint/         # ESLint (static, offline)
│           ├── claude/         # AI validator (Groq Llama)
│           ├── tree-sitter-validator/  # Tree-sitter (static)
│           └── typescript-validator/   # TypeScript compiler (static)
├── docs/                       # Documentation
├── scripts/                    # Utility scripts
├── monitoring/                 # Prometheus config
└── test-full-repo/             # Integration tests
```

---

## 🏗️ Architecture

### Runtime Components

| Component | Tech Stack | Port | Role |
|-----------|-----------|------|------|
| `apps/api` | Express + Socket.IO + Mongoose | 3000 | HTTP API, WebSocket hub, job enqueuer |
| `apps/worker` | Agenda.js + Mongoose | - | Job consumer, runs AI validation |
| `apps/dashboard` | Next.js 14 + Tailwind | 3002 | Web UI, user management |
| `apps/cli` | Commander + Inquirer | - | Terminal chatbot assistant |
| `extensions/vscode` | VS Code Extension API + Webpack | - | IDE sidebar, incremental diff cache |

### Design Principle
> **Villa Code is analysis-on-demand. Triggering is handled by the editor.**

The API is **stateless** — it validates code on request and returns structured results. The extension handles all triggering logic (file save, pause typing, commands).

---

## 🔐 Authentication & Authorization

### JWT Flow
```
Login → { accessToken (30m), refreshToken (7d), user }
```
- Tokens stored in **VS Code SecretStorage** (never settings.json)
- Refresh tokens are **single-use** and rotated on each refresh
- BYOK users store API keys in SecretStorage (AES-256-GCM encrypted)

### Middleware Stack (Validation Routes)
```
authenticate → quotaCheck → creditCheck → abuseProtection → rateLimiter → burstLimiter → handler
```

---

## 💳 Credit System

### Plans
| Plan | Price | Credits | RPM | Monthly Validations | Queue Priority |
|------|-------|---------|-----|---------------------|----------------|
| Free | $0 | 1,000,000 | 10 | 100 | 10 (lowest) |
| Pro | $8/mo | 4,000,000 | 60 | 2,000 | 3 |
| Team | $8/mo | 5,000,000 | 120 | 10,000 | 2 |
| Enterprise | Contact | Unlimited | 500 | Unlimited | 1 (highest) |

### Credit Deduction Flow
1. **Gate check**: `checkCreditsMiddleware` verifies balance > 0
2. **AI call**: `orchestrateValidation()` calls LLM
3. **Deduction**: `CreditService.deductActual(userId, tokensUsed)` post-AI
4. **BYOK users**: Bypass both quota and credit gates entirely

---

## 🔄 Validation Flow

### Path A — Single File / Sync (< 5s)
```
Extension → POST /api/v1/validate/code → middleware stack → orchestrateValidation() → result
```

### Path B — Async Queue (long-running)
```
Extension → POST /api/v1/validate/async → QueueService.addJob() → { jobId }
Worker → Agenda polls → orchestrateValidation() → job.save()
Extension → Polls GET /api/v1/validate/jobs/:jobId/status → result
```

### Path C — Workspace Stream (project-wide)
```
Extension → POST /api/v1/validate/workspace/stream → SSE response
For each file: orchestrateValidation() → SSE event → file-complete
```

---

## 🧩 Validator Plugins

### Plugin Architecture
- **SDK**: `packages/validator-sdk` defines `ValidatorPlugin`, `ValidationInput`, `ValidationResult`
- **Registry**: `PluginRegistry` loads plugins from `packages/validators/code/*/manifest.json`
- **Manager**: `validatorManager` filters validators by language/capabilities

### Available Validators

| Plugin | Type | Languages | Network | Offline |
|--------|------|-----------|---------|---------|
| ESLint | static | JS, TS | ❌ | ✅ |
| TreeSitter | static | JS, TS | ❌ | ✅ |
| TypeScript | static | TS | ❌ | ✅ |
| AI (Groq Llama) | ai | * (all) | ✅ | ❌ |

### Validator Selection
- Language-based filtering (e.g., TypeScript only runs on `.ts/.tsx`)
- Capability-based (incremental, batch, streaming)
- Privacy mode respected (local-only skips AI validators)

---

## 💾 Caching

### L1 — DiskCache (Server-Side)
- **Location**: `<repo-root>/.cache/validations/`
- **Key**: SHA256 of `content + language + preferences + plan + cacheVersion`
- **Format**: JSON files, sharded by first 2 hex chars (256 subdirs)
- **TTL**: Configurable (default 24h)
- **Shared**: API + worker read/write same directory

### L2 — ClineIncrementalValidator (Client-Side)
- **Location**: VS Code globalStorage
- **Strategy**: Line-by-line diff analysis
- **Benefit**: Sends only changed lines to API (saves tokens)

---

## 🛡️ Security Measures

- **PII Redaction**: Automatic removal of emails, phones before AI calls
- **Path Traversal Prevention**: All file reads resolve to absolute paths, verified within workspace
- **Command Injection Prevention**: `execFileAsync()` never interpolates user input
- **JWT Verification**: `jwt.verify()` with `algorithms: ['HS256']` on every request
- **API Keys in SecretStorage**: Never written to settings.json
- **BYOK Key Never Queued**: `QueueService.computeJobData()` strips apiKey field
- **Fail-Open Abuse Protection**: DB errors allow requests through (avoid locking users out)

---

## 🚀 Deployment

### Render.com
```yaml
# render.yaml defines:
- extention-api (web service)
- extention-worker-1, extention-worker-2, extention-worker-3 (background workers)
```

### Local Development (PM2)
```bash
# Build
cd apps/api && npm run build
cd apps/worker && npm run build

# Start (production)
WORKER_REPLICAS=3 pm2 start ecosystem.config.js
```

### Scaling Formula
```
Total parallel AI calls = WORKER_REPLICAS × AGENDA_CONCURRENCY
Example: 3 replicas × 5 concurrency = 15 parallel AI calls
```

---

## 🔧 Environment Variables

### Critical Variables
```env
# MongoDB (required)
MONGODB_URI=mongodb+srv://...

# JWT (required, min 32 chars)
JWT_SECRET=your-secret-key

# AI Provider (for non-BYOK users)
PLATFORM_PROVIDER=openrouter
PLATFORM_API_KEY=sk-or-v1-...
PLATFORM_BASE_URL=https://openrouter.ai/api/v1
PLATFORM_MODEL=deepseek/deepseek-v4-flash

# Worker
AGENDA_CONCURRENCY=5
AGENDA_POLL_INTERVAL=1 second

# Cache
DISK_CACHE_DIR=  # blank = <repo>/.cache/validations
```

---

## 📊 API Routes

### Auth
- `POST /api/v1/auth/login` — Email/password login
- `POST /api/v1/auth/refresh` — Refresh JWT
- `POST /api/v1/auth/logout` — Invalidate refresh token

### Validation
- `POST /api/v1/validate/code` — Single file sync
- `POST /api/v1/validate/text` — Text file sync
- `POST /api/v1/validate/design` — Design file sync
- `POST /api/v1/validate/async` — Enqueue for async processing
- `GET /api/v1/validate/jobs/:id/status` — Poll job status
- `POST /api/v1/validate/workspace/stream` — SSE stream (project-wide)

### User
- `GET /api/v1/usage/credits` — Get credit balance
- `GET /api/v1/usage/history` — Validation history

### Admin
- `GET /api/v1/admin/stats` — System statistics
- `GET /api/v1/admin/validations/recent` — Recent validations

---

## 🖥️ VS Code Extension

### Commands
- `Villa: Validate File` (`Ctrl+Shift+V`)
- `Villa: Validate Selection`
- `Villa: Validate Workspace`
- `Villa: Open Validation Panel`
- `Villa: Configure Settings`
- `Villa: Login` / `Villa: Logout`

### Extension Architecture
```
extension.ts                 ← activation, command registration
  ├── AuthManager            ← JWT login/logout/refresh
  ├── SecretsManager         ← API key + BYOK key in SecretStorage
  ├── ValidationClient       ← HTTP + WebSocket client
  ├── ClineIncrementalValidator ← client-side diff cache
  ├── SidebarViewProvider    ← VS Code WebviewView
  └── DiagnosticsManager     ← VS Code Problems panel
```

### Settings
```json
{
  "aiValidator.apiUrl": "https://api.villacode.site",
  "aiValidator.privacyMode": "third-party-allowed",
  "aiValidator.autoValidate": false,
  "aiValidator.debounceDelay": 500,
  "aiValidator.maxIssues": -1
}
```

---

## 💻 CLI Tool

### Commands
```bash
villacode chat              # Interactive assistant (default)
villacode validate <file>   # One-shot validation
villacode project <path>    # Validate entire project
villacode watch [dir]       # Watch files for changes
villacode config            # Manage configuration
villacode history           # Show validation history
villacode login             # Log in
villacode logout            # Log out
```

### Interactive Chat Features
- **Scope Detection**: Auto-detects file/project/git-changed context
- **Streaming Responses**: Real-time AI output
- **Memory**: Session persistence across commands
- **BYOK Support**: Use your own AI provider key

---

## 🗂️ Key Files Reference

### API Server
- `apps/api/src/server.ts` — Express server setup
- `apps/api/src/config/index.ts` — Configuration (env vars)
- `apps/api/src/config/plans.ts` — Plan definitions
- `apps/api/src/orchestrator/index.ts` — Validation orchestrator (core logic)
- `apps/api/src/services/DiskCache.ts` — Disk cache implementation
- `apps/api/src/services/CreditService.ts` — Credit management
- `apps/api/src/services/QueueService.ts` — Agenda job queue
- `apps/api/src/services/UserConcurrencyService.ts` — Per-user concurrency control

### Worker
- `apps/worker/src/worker.ts` — Agenda job handler

### Extension
- `extensions/vscode/src/extension.ts` — Extension entry point
- `extensions/vscode/src/auth/AuthManager.ts` — JWT authentication
- `extensions/vscode/src/client/ValidationClient.ts` — API client
- `extensions/vscode/src/ui/SidebarViewProvider.ts` — Webview sidebar
- `extensions/vscode/src/incremental/ClineIncrementalValidator.ts` — Diff cache

### CLI
- `apps/cli/src/index.ts` — CLI entry point
- `apps/cli/src/agent/ChatAgent.ts` — Chat assistant logic
- `apps/cli/src/commands/*.ts` — Command implementations

### Shared Packages
- `packages/shared/src/types/` — Shared TypeScript types
- `packages/shared/src/utils/` — Utility functions
- `packages/validator-sdk/src/` — Validator plugin SDK

---

## 🧪 Testing

```bash
# Run all tests
pnpm test

# Run specific package
pnpm --filter=@ai-validator/api test

# Type checking
pnpm --filter=@ai-validator/api typecheck
```

---

## 📝 Development Workflow

### Local Setup
```bash
# 1. Clone and install
git clone <repo>
cd ai-validator
pnpm install

# 2. Set up environment
cp apps/api/.env.example apps/api/.env
# Edit .env with MongoDB URI, JWT_SECRET, AI provider keys

# 3. Start services
pnpm dev:api        # API server on port 3000
pnpm dev:worker     # Background worker
pnpm dev:dashboard  # Dashboard on port 3002

# 4. Install VS Code extension
cd extensions/vscode
npm run package
# Install .vsix in VS Code
```

### Build for Production
```bash
pnpm build          # Build all packages
pnpm start          # Start all services
```

---

## 🔍 Common Issues & Solutions

### "Credits not moving after validation"
- Worker must connect Mongoose BEFORE processing jobs (CreditService needs DB)
- Check `AGENDA_CONCURRENCY` and worker replicas

### "Cache not shared between API and Worker"
- DiskCache is anchored to `__dirname`, not `cwd`
- Both must resolve to same `<repo>/.cache/validations/`

### "JWT verification failed"
- `JWT_SECRET` must be at least 32 characters
- Same secret must be used across all services

### "Validator not found for language"
- Check `manifest.json` `supportedLanguages` array
- Ensure plugin is in `packages/validators/code/*/`

---

## 🎨 UI/UX Notes

### Severity Levels
- **Critical** (red): Must fix immediately
- **Major** (orange): Should fix soon
- **Minor** (yellow): Nice to have
- **Info** (blue): Informational

### Badge System
- ⚡ ESLint — Local validation
- 🚀 Groq Llama 8B — Fast AI
- 🧠 Groq Llama 70B — Smart AI
- 💎 Groq Llama 70B Alt — Alternative AI

---

## 📚 Documentation Index

- `VILLA_ARCHITECTURE.md` — Full architecture documentation
- `docs/architecture.md` — Design principles
- `VALIDATOR_SETUP.md` — Validator configuration
- `AI_VALIDATOR_SETUP.md` — Extension setup guide
- `AI_FIX_ENGINE_SETUP.md` — Auto-fix engine
- `DEBUGGING_GUIDE.md` — Troubleshooting

---

## 🚧 Roadmap

### Completed
- ✅ VS Code extension with validation
- ✅ ESLint + AI validators
- ✅ Disk caching
- ✅ JWT authentication
- ✅ Credit system
- ✅ BYOK support
- ✅ CLI chatbot
- ✅ Incremental validation
- ✅ Multi-file validation
- ✅ GitHub PR review integration

### In Progress
- 🔄 Incremental validation optimization
- 🔄 Multi-LLM ensemble
- 🔄 Worker queue optimization
- 🔄 Billing & quotas

### Planned
- 📋 Repository-wide scanning
- 📋 Custom validator plugins
- 📋 Team collaboration features
- 📋 Enterprise SSO & audit logs
- 🔮 Local LLM support (Ollama)
- 🔮 CI/CD integration

---

*This document serves as a comprehensive reference for understanding the Villa Code / AI Validator project architecture, components, and development workflow.*
