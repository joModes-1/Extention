# Create account

Create account lets a visitor open signup from the marketing CTA or login, enter email and password, and either verify email or get sent to login if the user already exists.

## Sub-features

- `signup-via-cta` reaches `/signup` from `Start Free Review` (`/register` redirect).
- `signup-via-login` reaches `/signup` from login `Create account`.
- `signup-fields` shows Email, Password, optional Organization, and `Create account`.
- `signup-submit-api` (needs API + Mongo) moves to heading `Check your email` or redirects existing users to `/login`.

## How to get to it (user POV)

- Choose `Start Free Review` on `/`.
- Open `/register` (redirects to `/signup`).
- Open `/signup`.
- Choose `Create account` on `/login`.

## Driving it with Cursor browser

Preconditions:

- Doctor `ok: true`.
- `signup-submit-api` needs API health and MongoDB. Without them, stop after proving the form renders.

- **Via CTA.** From `/`, click `Start Free Review`. Heading `Create Account` and copy `Get started with AI Validator.`
- **Via login.** From `/login`, click `Create account`. Same heading. Link `Sign in` returns to `/login`.
- **Fields.** Labels `Email`, `Password`, `Organization (optional)`, button `Create account`. Password input has `minLength` 8.
- **Submit without API.** If doctor reported API unreachable, click `Create account` after filling a disposable email and an 8+ char password. Expect `Cannot reach the server. Check your connection.` That proves the error path only.
- **Submit with API.** Use a unique `verify+<run-id>@example.com`. Success heading `Check your email` mentioning that address. `USER_EXISTS` (409) navigates to `/login` with email prefilled.
- **Proof.** Screenshots of the form and of either the verify-email step or the in-page error. Do not store the password in `meta.json`.

## Gotchas

- `/register` is not a separate UI; it `redirect()`s to `/signup`.
- Signup does not take you to `/choose-plan` until email verification succeeds (`onVerify` uses `nextPath`, default `/dashboard` — note this differs from login's `/choose-plan` default).
- IDE query params `ide` and `redirect` change post-auth to `/login/success` with tokens in the query string. Do not capture that URL in screenshots.
- Creating users writes MongoDB `ai_validator`. Shared DB is not isolated across parallel verify runs.
