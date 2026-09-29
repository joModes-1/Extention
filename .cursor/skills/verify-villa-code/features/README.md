# Villa Code dashboard verification map

This directory is the maintained source for verifying user-facing behavior of the Villa Code dashboard (`apps/dashboard` on the verify URL). Read this index before driving, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch with `node .cursor/skills/verify-villa-code/scripts/launch.mjs` so `.run/instance.json` exists.
- Default URL `http://127.0.0.1:3002` unless `VILLA_VERIFY_PORT` / `VILLA_DASHBOARD_URL` say otherwise.
- Run `node .cursor/skills/verify-villa-code/scripts/doctor.mjs` and require `ok: true`.
- Never drive an instance that this run did not start.
- pnpm workspaces installed (`pnpm install` at repo root). Command is `pnpm`, not npm.
- API + MongoDB are **not** part of baseline. Features that POST credentials say so in their preconditions.
- Do not use the developer's logged-in production dashboard.

## Driving conventions

- Start every recipe from `/` unless preconditions say otherwise.
- Prefer accessible names: `Start Free Review`, `Sign in`, `Create account`, `Documentation`, `System Status`.
- Treat commands as literal.
- Browser: Cursor `browser_*` tools against the verify URL.
- HTTP: `curl`/`fetch` the same origin for status codes and HTML substrings.
- After mutations (register), do not delete production users; only delete accounts created with an obvious verify email if a cleanup admin path exists. Default: leave the verify user and record the email in evidence.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot and a screenshot with Villa Code identity visible (heading or nav).
- HTTP proof includes the request, status, and a body excerpt.
- Mutation proof includes a second read (reload `/login` still signed in, or `/choose-plan` heading).
- Record feature ID and entry point in `evidence/<run-id>/meta.json`.
- Report an unreachable path with the attempted command and unmet precondition.
- Do not report a skipped entry point as verified through a different path.
- Login against a missing API is a failed drive, not a product bug proof, unless doctor already reported API down and the claim is the in-page error `Cannot reach the server. Check your connection.`

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with Cursor browser`
4. `Gotchas`

## Features

- [Marketing home](./marketing-home.md) covers the public landing page, hero CTA, and features section.
- [Sign in](./sign-in.md) covers the login form, invalid-credential error, and API-down error.
- [Create account](./create-account.md) covers signup via `/register` redirect and the create-account form.
- [Docs hub](./docs-hub.md) covers `/docs` and the three documentation cards.
- [System status](./system-status.md) covers `/health` proxied through the dashboard to the API.
