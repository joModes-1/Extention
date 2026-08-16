# BWAT.md

This file provides guidance to Bwat when working with code in this repository.

## Tech Stack

- Monorepo: pnpm 10 workspaces + turbo (`apps/*`, `packages/*`, `extensions/*`)
- `apps/api` — Express + Mongoose (MongoDB) + Zod + jsonwebtoken + socket.io; TypeScript, 2-space indent
- `apps/dashboard` — Next.js 14 (port 3002) + Tailwind 3.4 + lucide-react + recharts; shadcn-style CSS-var tokens
- `apps/cli` — commander-based chatbot (BYOK review/fix/validate-full)
- `apps/worker` — background jobs (validation, autofix, analytics)
- `extensions/vscode` — the "villa-code" VS Code extension (TypeScript, webpack build, 4-space indent)
- `packages/shared` (`@ai-validator/shared`), `packages/validator-sdk`, `packages/validators`
- `cline-main/` — vendored upstream Cline engine source. NOT the runtime engine; do not edit for project features

## Brand Identity

**Extension webview** (inline CSS in `SidebarViewProvider.getWebviewContent`):
- Primary: `#7c5cff` (`--villa-violet`)
- Accent: `#22d3c5` (`--villa-teal`)
- Gradient: `linear-gradient(135deg, #7c5cff, #22d3c5)` (`--villa-grad`)
- Chat tab background: `#0f1120` (midnight); surfaces = `color-mix(vscode-editor-background + violet tint)`
- Radius: `10px` (`--villa-radius`); fonts inherit VS Code's `--vscode-font-family`

**Dashboard** (`apps/dashboard/src/app/globals.css`, shadcn-style hsl tokens):
- `--primary: 220.9 39.3% 11%`, `--background: 210 20% 98%`, `--border: 220 13% 91%`, `--radius: 0.75rem`
- Dark mode via `.dark` class; zinc-ish neutral palette

## Coding Conventions

- Extension `src/` uses 4-space indent; `apps/*` use 2-space. Match per-package.
- NEVER surface the name "Cline" in user-facing strings — `scrubBrand()` rewrites it to "Villa Code" in the webview and the chat master prompt forbids it.
- The webview HTML/CSS/JS is one giant template literal inside `SidebarViewProvider.getWebviewContent()` — deliberate; don't extract it into files without coordination.
- API routes: zod `validateRequest` + `authenticate` middleware on every route; throw `AppError` (errorHandler formats it); each router `export default router`, mounted in `routes/index.ts` under `/api/v1`.
- Mongoose models use `timestamps: true` and `userId: { type: String, required: true, index: true, ref: 'User' }`.
- Auth via Bearer JWT (HS256 whitelist) or `x-api-key`; `GET` may accept `?token=` for SSE only.
- Keep scan-prompt files in sync: `extensions/vscode/docs-system/reverse-scan/` and `system-validation/docs-system/reverse-scan/` are the two LIVE copies (extension and CLI read them). They must stay identical — a CI hash check is the intended guard.

## Architecture Notes

- **The chat AI is the globally installed `cline` CLI, spawned as a child process** (`cline --plan/--act --yolo --cwd <root> <prompt>`), plain mode, stdout streamed to the webview. `resolveChatClineLauncher` searches npm global roots only — the vendored `cline-main/` is not used at runtime.
- **Two validator tracks coexist deliberately**: server-side `validateSync` (ESLint + LLM, severities critical/major/minor/info) powers `/review`; the local Cline MAP/REDUCE fleet (P0/P1/P2 taxonomy) powers `/validate-full` and `/guard`. Findings are NOT deduped across them.
- **Incremental validation**: baseline persisted in `scan-results/full-validation/.validation-state.json`; diff is `git diff --name-status <baseline> HEAD` (a tree diff — commit count is irrelevant); only changed units re-scan; FLAW DELTA block decides whether REDUCE is skipped (fails open).
- **`/guard` = 3 steps**: document (incremental validate-full substep) → review changed files → impact pass (`06-impact-prompt.md`, verdict SAFE/RISKY/BREAKING). The baseline is captured before step 1.
- **Dollar wallet**: display dollars = real spend × 2 markup; extension deducts real OpenRouter cost via `POST /api/v1/validation-wallet/deduct`; top-ups $2–$8 via PesaPal/Paddle.
- **Run-report telemetry**: on finalize, incremental `/validate-full` and `/guard` POST commit + chat transcript to `POST /api/v1/feedback/ai-run` (model `AiRunReport`). First/full scans send nothing. Best-effort, fire-and-forget.
- **Chat memory compression**: turns store deterministic `promptText` summaries (extracted actions + reply tail — never AI-written) and full transcripts are archived to extension `globalStorage/chat-logs/<session>/`; the prompt tells the agent to READ the log file when a question needs detail. `CHAT_MAX_PROMPT_BYTES` (24 KB) caps context.
- Chat hang protection: `CHAT_STALL_TIMEOUT_MS` (3 min no output) and `CHAT_MAX_RUN_MS` (20 min) kill a stuck engine; only file-lock errors (EBUSY/EPERM) are auto-retried, never timeouts (act-mode retry could double-apply edits).
- The reverse-scan prompt set (11 files: 00-overview → 08-doc-dependency-map) is the product's prompt framework; `07-issue-taxonomy.md` clamps severities per category and suppresses linter noise by design.

## Commands

- Extension: `cd extensions/vscode && npm run build` (webpack, ~1–2 min); typecheck `npx tsc -p ./ --noEmit`; package `npm run package`.
- API: `cd apps/api && npm run build` (tsc); typecheck `npx tsc --noEmit`.
- Root: `pnpm install` (pnpm 10), `pnpm start:api`, `pnpm dev:api` (turbo), `pnpm build`.
- Verify the chat engine exists: `npm i -g cline` (the extension will say "engine not found" otherwise).

## Gotchas

- `SCAN_VERBOSE_STREAMING` in `SidebarViewProvider.ts` MUST stay `false` for wallet billing: when true, scans run plain mode (no `--json`), cost extraction returns 0, and the dollar wallet is never deducted (the chat announces "deduction is paused").
- `temp-test/` is a historical archive — zero runtime references. Restructuring/deleting it never affects behavior. `system-validation/` at the repo root IS live (CLI + extension fallback).
- Build failures with `EPERM`/`EBUSY` on Windows usually mean a dev server or another process holds files (e.g. `.next/`, Prisma client) — stop it, then rebuild.
- API JSON body limit is 10 MB; the Paddle webhook mounts `express.raw()` BEFORE `express.json()` in `server.ts` — keep that order.
- Extension API URL config: `aiValidator.apiUrl` (default `https://api.villacode.site`, local dev `http://localhost:3000`); dashboard runs on port 3002; API needs MongoDB.
- Do not read or edit `.env*` files unless explicitly asked — per-developer secrets live there (API keys, JWT secret, DB URIs).
