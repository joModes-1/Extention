# Docs hub

The documentation hub at `/docs` lists Getting Started, VS Code Extension, and API Reference as real routes a user can open from the public site.

## Sub-features

- `docs-index` shows heading Developer Hub and breadcrumb Villa Code / Documentation.
- `docs-getting-started` opens `/docs/getting-started`.
- `docs-vscode` opens `/docs/vscode-extension`.
- `docs-api` opens `/docs/api-reference`.

## How to get to it (user POV)

- Choose footer `Documentation` from `/`.
- Open `/docs` directly.
- Choose a card title on the hub.

## Driving it with Cursor browser

Preconditions:

- Doctor `ok: true`. No API required.

- **Open hub.** Navigate to `/docs` or click footer `Documentation`. Snapshot contains `Developer Hub` and links `Getting Started`, `VS Code Extension`, `API Reference`.
- **Getting Started.** Click `Getting Started`. URL is `/docs/getting-started`. Capture heading from that page.
- **VS Code Extension.** Return to `/docs`, click `VS Code Extension`. URL `/docs/vscode-extension`.
- **API Reference.** Return to `/docs`, click `API Reference`. URL `/docs/api-reference`.
- **Proof.** `docs-hub.png` plus one screenshot per opened card. `meta.json` feature id `docs-hub`.

## Gotchas

- Home-page footer item labeled `API Reference` is `href="#"` and is not this feature. Use the hub card.
- Security & Privacy card points at `/docs/getting-started#security`, not a separate app route.
- Docs are public; do not require a session cookie.
