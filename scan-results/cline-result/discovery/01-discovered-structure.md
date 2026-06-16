# 01 — Discovered Structure: cline-main

**Scan Date:** 2026-06-14  
**Scope:** `cline-main/cline-main/` — open-source Cline AI coding assistant, cloned and used as autofix engine by Villa Code API.  
**Scan Type:** Scoped integration scan — only the autofix feature surface and its dependencies are fully documented. Unrelated pages, CLI UI, and unused providers are listed but not deep-scanned.

---

## 1. Project Type and Purpose

`cline-main` is a cloned copy of the open-source [Cline](https://github.com/cline/cline) VS Code extension. Villa Code does NOT use it as a VS Code extension. It uses it as a **headless AI code-editing engine** via a compiled CommonJS bundle.

The only feature used from cline-main by Villa Code is the **autofix pipeline**: send a prompt → AI calls `replace_in_file` or `write_to_file` → file on disk is patched → `attempt_completion` signals done.

---

## 2. Repository Layout

```
cline-main/cline-main/
├── src/                          Host-owned TypeScript source (865 .ts files)
│   ├── autofix-entry.ts          ENTRY POINT — what Villa Code requires
│   ├── config.ts                 ClineEndpoint config
│   ├── common.ts                 Shared constants
│   ├── vscode-shim.ts            VS Code API stub (used by build)
│   ├── core/
│   │   ├── api/                  AI provider adapters (30+ providers)
│   │   ├── assistant-message/    SEARCH/REPLACE diff engine
│   │   ├── context/              Context window management, tracking
│   │   ├── controller/           Main Controller class + sub-handlers
│   │   ├── hooks/                Lifecycle hooks (TaskStart, TaskComplete, etc.)
│   │   ├── locks/                Task locking (prevents concurrent runs)
│   │   ├── prompts/              System prompt assembly + per-model variants
│   │   ├── storage/              StateManager (in-memory + file persistence)
│   │   ├── task/                 Task execution loop + tool handlers
│   │   └── workspace/            WorkspaceRootManager
│   ├── hosts/
│   │   ├── host-provider-standalone.ts   HEADLESS HOST — stubs all VS Code APIs
│   │   └── vscode/               VS Code gRPC host (NOT used by Villa Code)
│   ├── integrations/
│   │   ├── editor/               DiffViewProvider (applies edits to disk)
│   │   ├── checkpoints/          Git checkpoint integration
│   │   └── terminal/             Terminal execution integration
│   ├── services/                 Ripgrep, tree-sitter, MCP, telemetry, etc.
│   ├── shared/                   Types, proto, storage helpers, net utils
│   └── utils/                    Path helpers (toPosix — CRITICAL for autofix)
├── dist-autofix/                 PRE-BUILT BUNDLE (consumed by Villa Code API)
│   ├── autofix-entry.cjs         Main bundle (44.6 MB)
│   ├── autofix-entry.cjs.map     Source map (75.3 MB)
│   ├── host-provider-standalone.cjs  Standalone host (5.7 KB)
│   └── vscode-stub.cjs           VS Code shim (6.7 KB)
├── build-autofix-server.mjs      BUILD SCRIPT — produces dist-autofix/
├── package.json                  Dependencies
├── cli/                          Cline CLI (React Ink TUI) — NOT used by Villa Code
├── evals/                        Evaluation framework — NOT used by Villa Code
└── docs/                         Documentation site — NOT used by Villa Code
```

---

## 3. Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript (strict) |
| Bundle Tool | esbuild (produces CJS for Node 18) |
| AI Protocol | Anthropic messages API (streaming) |
| File Edit Engine | Custom SEARCH/REPLACE parser (`diff.ts`) |
| State Persistence | File-based (JSON), debounced 500ms writes |
| VS Code APIs | Shimmed out for headless use |
| gRPC | Generated protobuf (NOT used in headless mode) |
| Testing | Mocha + NYC (unit); Playwright (E2E) — not run by Villa Code |

---

## 4. How Villa Code Connects

```
apps/api/src/integrations/autofix/cline-engine.ts
  → require('dist-autofix/autofix-entry.cjs')
  → destructures: { HostProvider, Logger, ClineEndpoint, createStorageContext, StateManager, Controller }
  → boots once, reuses Controller across tasks (singleton pattern)
```

The connection is a **Node.js require()** call to the pre-built CJS bundle. Villa Code does NOT re-build the bundle at runtime — it uses the pre-built files in `dist-autofix/`.

---

## 5. Environment Variables Used by cline-main (Autofix Mode)

None — cline-main reads no env vars directly in headless mode. All configuration is passed programmatically via `StateManager.setApiConfiguration()` from `cline-engine.ts`, which reads:

- `process.env.PLATFORM_PROVIDER` → `apiProvider`
- `process.env.PLATFORM_API_KEY` → `openRouterApiKey` or `apiKey`
- `process.env.PLATFORM_MODEL` → `openRouterModelId` or `apiModelId`

---

## 6. Build Command

```bash
cd cline-main/cline-main
node build-autofix-server.mjs
```

Outputs to `dist-autofix/`. Must be re-run after any source change to `src/`.

---

## 7. Intentionally Unscanned External Areas

| Area | Reason |
|---|---|
| `cli/` — React Ink TUI | Not used by Villa Code API |
| `evals/` — eval framework | Not used by Villa Code API |
| `docs/` — mintlify site | Not used by Villa Code API |
| `src/hosts/vscode/` — gRPC host | Replaced by standalone host in bundle |
| `src/core/api/providers/` (30+ providers) | Only openrouter is used via env var; others are dead code in the bundle |
| `src/services/browser/` | Browser automation, not used in autofix |
| `src/services/mcp/` | MCP servers, not configured in Villa Code autofix |
| `src/test/` | Test fixtures, not part of production behavior |
| `src/generated/grpc-*/` | gRPC stubs, stubbed out in bundle |
