---
name: verify-villa-code
description: Drive the Villa Code (AI Validator) Next.js dashboard the way a user does — marketing home, sign-in, signup, docs, and system status. Use when proving dashboard UI, auth screens, or public docs work locally; not for the VS Code sidebar unless a separate extension harness exists.
---

# Verify Villa Code dashboard

This skill is for agents. Villa Code's primary product is the VS Code extension (`extensions/vscode`, publisher `ai-validator.villa-code`). This skill drives the **dashboard web UI** (`apps/dashboard`) because that is the surface an agent can launch and click without attaching to a developer's editor session.

Other surfaces (do not pretend they were verified here):

- VS Code / Cursor / Windsurf extension sidebar
- Express API (`apps/api`, default `http://127.0.0.1:3000`, `GET /health` and `GET /api/v1/health`)
- Agenda worker (`apps/worker`)
- Autofix Cline engine (`cline-main/cline-main`)
- CLI (`apps/cli`)

Repo root: the workspace that contains `apps/dashboard` and `pnpm-workspace.yaml`. Always `pnpm`, never npm.

## Launch

Exact command from repo root:

```bash
node .cursor/skills/verify-villa-code/scripts/launch.mjs
```

Override port if 3002 is taken by a non-verify process:

```bash
set VILLA_VERIFY_PORT=3102
node .cursor/skills/verify-villa-code/scripts/launch.mjs
```

Ready when `launch.mjs` prints `ready pid=… url=http://127.0.0.1:<port>` and `GET` of that URL returns HTML containing `Find Bugs Before` / Villa Code marketing copy.

What it starts: `pnpm --filter ai-validator-dashboard exec next dev -p <port> -H 127.0.0.1` with `NEXT_PUBLIC_APP_URL` pointed at the verify URL and `API_URL` / `NEXT_PUBLIC_API_URL` defaulting to `http://127.0.0.1:3000`.

Teardown:

```bash
node .cursor/skills/verify-villa-code/scripts/cleanup.mjs
```

That kills only the pid in `.cursor/skills/verify-villa-code/.run/instance.json`. It never process-name-kills `node` or `next`. Evidence under `evidence/` stays.

If `apps/dashboard` cannot start (missing `pnpm install`, missing Next), fix the workspace first. Do not drive `https://villacode.site` as a substitute for a local proof unless the task is explicitly production.

## Doctor

Run first whenever anything looks off:

```bash
node .cursor/skills/verify-villa-code/scripts/doctor.mjs
```

Pass only when:

- `.run/instance.json` exists and its pid is alive
- `VILLA_DASHBOARD_URL` (or `http://127.0.0.1:${VILLA_VERIFY_PORT:-3002}`) matches that instance
- `GET /` is 200 with Villa Code marketing HTML
- `GET /login` is 200 and contains `Sign in`

Doctor also probes `API_URL/health`. A down API does **not** fail doctor. It prints that login, register, and `/health` (system status page) will fail. Do not mark those features verified without a live API + MongoDB.

If doctor fails because the port is a foreign dashboard: stop. Do not click through the user's session.

## Drive

Harness: Cursor browser tools (`browser_navigate`, `browser_snapshot`, `browser_click`, `browser_fill`, `browser_take_screenshot`) against the verify URL, plus `curl`/fetch for HTTP bodies.

Stable handles (from `apps/dashboard` source, not CSS position):

| User control | Handle |
|---|---|
| Home hero CTA | link name `Start Free Review` → `/register` (server redirect to `/signup`) |
| Home how-it-works | link name `How it Works` → `#features` |
| Footer system status | link name `System Status` → `/health` |
| Footer docs | link name `Documentation` → `/docs` |
| Global nav | link name `Sign in` → `/login` |
| Sign-in heading | heading `Sign in` |
| Email | textbox / label `Email`, placeholder `you@example.com` |
| Password | textbox / label `Password` |
| Submit sign-in | button name `Sign in` (loading: `Signing in…`) |
| Create account from login | link `Create account` → `/signup` |
| Signup heading | heading `Create Account` |
| Signup submit | button `Create account` (loading: `Creating account…`) |
| Optional org | label `Organization (optional)` |
| Docs hub heading | `Developer Hub` (page title copy) |
| Docs cards | links `Getting Started`, `VS Code Extension`, `API Reference` |
| Choose-plan heading (after successful auth) | `Choose how to use Villa` |

Read `.cursor/skills/verify-villa-code/features/README.md` and the matching feature file before a run. Start from the baseline in that README unless the feature file says otherwise.

Never:

- Submit a real payment on `/checkout`
- Hit production `https://extention-4ky7.onrender.com` or `https://villacode.site` for local proofs
- Derive `userId` from query strings in new code (existing app rule); verification should use the login form, not forged cookies
- Double-drive: two verify instances need two ports (`VILLA_VERIFY_PORT`). They still share MongoDB if the API is the same — mutating auth against a shared `ai_validator` database is not isolated. Prefer read-only public pages, or a dedicated verify Mongo URI, for mutations.

## Evidence

Put artifacts in:

`.cursor/skills/verify-villa-code/evidence/<run-id>/`

`run-id` = UTC `YYYYMMDDTHHMMSSZ` plus the feature id, e.g. `20260921T142200Z-marketing-home`.

Required for a pass:

- The real user path (click/type/navigate), not only `curl` of an HTML route when the claim is UI behavior
- Action + resulting state (snapshot or screenshot **after** the click, not only the destination URL)
- HTTP body or status when the feature talks to the API
- Side effects when claiming persistence (new user in Mongo, session cookie). Public page proofs do not need a DB row
- `feature-id` and entry point recorded in `evidence/<run-id>/meta.json`

Mocks are not allowed for login/register. If SMTP is unset, signup may still create a user and show `Check your email`; capture that UI, do not invent a verification code.

Cleanup must not delete `evidence/`.

## Cleanup

```bash
node .cursor/skills/verify-villa-code/scripts/cleanup.mjs
```

Removes the launched Next process and `.run/instance.json`. Leaves `evidence/` and `.run/dashboard.log` (log is under `.run/` and is discarded next launch overwrite — copy the log into `evidence/<run-id>/dashboard.log` if the proof needs it).

## Helpers

All from repo root:

```bash
node .cursor/skills/verify-villa-code/scripts/launch.mjs
node .cursor/skills/verify-villa-code/scripts/doctor.mjs
node .cursor/skills/verify-villa-code/scripts/cleanup.mjs
```

`launch.mjs` refuses if the target URL already answers without a live instance file. `doctor.mjs` refuses if the instance pid is dead. `cleanup.mjs` no-ops when there is no instance file.
