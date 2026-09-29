# Marketing home

The public landing page tells a visitor Villa Code reviews code in the editor, offers a free-start CTA, and links into docs, status, and sign-in without requiring an account.

## Sub-features

- `home-load` shows the hero heading about finding bugs before production.
- `home-cta-register` sends the visitor to account creation.
- `home-features` jumps to the on-page features section.
- `home-nav-signin` opens sign-in from global navigation.

## How to get to it (user POV)

- Open the dashboard origin `/`.
- Choose `Start Free Review`.
- Choose `How it Works`.
- Choose nav `Sign in`.
- Choose footer `Documentation` or `System Status`.

## Driving it with Cursor browser

Preconditions:

- `scripts/doctor.mjs` reports `ok: true` for the verify URL.
- Browser is pointed at that URL, not production.

- **Load home.** Navigate to `VILLA_DASHBOARD_URL` (default `http://127.0.0.1:3002/`). Snapshot shows heading text `Find Bugs Before` / `They Hit Production` and link `Start Free Review`.
- **Open features.** Click link `How it Works`. The `#features` heading `Engineered for Precision` is in the snapshot.
- **Start signup.** Click link `Start Free Review`. The browser reaches `/signup` (via `/register` redirect) with heading `Create Account`.
- **Sign in from nav.** Navigate back to `/` and click `Sign in`. Heading `Sign in` appears with Email and Password fields.
- **Proof.** Save `evidence/<run-id>/home.aria.txt`, `home.png` (hero visible), `after-cta.aria.txt` (Create Account), and `meta.json` with feature id `marketing-home` and entry `/`.

## Gotchas

- `/register` is a server redirect to `/signup`. Assert the signup heading, not that the path stayed `/register`.
- The VS Code mockup on the hero is decorative. Do not treat its `View Details` / `Dismiss` buttons as product controls.
- Footer `API Reference` currently points at `#` on the home page; the real API docs are `/docs/api-reference` from the docs hub. Do not mark footer API Reference verified.
- Production `https://villacode.site` is not this instance.
