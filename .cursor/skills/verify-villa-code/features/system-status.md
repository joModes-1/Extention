# System status

System status is the `/health` page. It loads `/api/health` on the dashboard, which proxies to the API `GET /api/v1/health`, and shows operational / outage copy from that JSON.

## Sub-features

- `status-open` reaches `/health` from footer `System Status`.
- `status-api-up` shows `All Systems Operational` or `Partial System Outage` from a 200/degraded payload.
- `status-api-down` shows failure copy when the proxy cannot reach the API.

## How to get to it (user POV)

- Choose footer `System Status` on `/`.
- Open `/health` directly.

## Driving it with Cursor browser

Preconditions:

- Doctor `ok: true` for the dashboard.
- `status-api-up` also needs `GET http://127.0.0.1:3000/api/v1/health` (or the configured `API_URL`) to answer. Root `GET /health` on the API is a shallower liveness JSON and is not what the page calls.

- **Open page.** Click `System Status` or go to `/health`. Snapshot includes the status heading (for example `All Systems Operational`, `Partial System Outage`, or `Major System Outage`).
- **Confirm proxy.** `curl` `http://127.0.0.1:<dash-port>/api/health` and `curl` `$API_URL/api/v1/health`. Status codes should match. Body includes `status` and `services.database` when the API is up.
- **Refresh.** Use the page's reload control if present (`ArrowPath` refresh). A second fetch updates the timestamp.
- **Proof.** `health.png`, `health.aria.txt`, and saved JSON from both the dashboard proxy and the API. Feature id `system-status`.

## Gotchas

- Dashboard `apps/dashboard/src/app/api/health/route.ts` requires `API_URL` or `NEXT_PUBLIC_API_URL`. Launch sets both to `http://127.0.0.1:3000` by default.
- API `GET /api/v1/health` is `unhealthy` (503) when MongoDB `readyState !== 1`, and `degraded` when no `PLATFORM_API_KEY` / `ANTHROPIC_API_KEY`. The UI maps those to Partial / Major outage labels.
- Do not treat API root `/health` (`status: healthy` without DB) as proof of this page.
- Auth cookie is forwarded if present; the health JSON is still a public status payload.
