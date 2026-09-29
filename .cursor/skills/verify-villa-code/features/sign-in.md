# Sign in

Sign in lets an existing AI Validator user enter email and password on `/login`, see errors without leaving the page, and after success land on plan choice or a `next` path.

## Sub-features

- `login-form` shows Email, Password, `Sign in`, and `Create account`.
- `login-invalid` shows an in-page error for bad credentials when the API is up.
- `login-api-down` shows `Cannot reach the server. Check your connection.` when the login POST cannot contact the dashboard API route / upstream.
- `login-success` (optional, needs a real user) reaches `Choose how to use Villa` at `/choose-plan` when no `next` query is set.

## How to get to it (user POV)

- Choose nav `Sign in` from `/`.
- Open `/login` directly.
- Choose `Sign in` from the signup screen.

## Driving it with Cursor browser

Preconditions:

- Doctor `ok: true`.
- For `login-invalid` or `login-success`: API `GET http://127.0.0.1:3000/health` answers JSON (Mongo may still be required for auth).
- Do not use production passwords in evidence files. Use a dedicated verify user.

- **Open form.** Navigate to `/login`. Snapshot: heading `Sign in`, text `Use your AI Validator account.`, labels `Email` and `Password`, button `Sign in`, link `Create account`.
- **Empty submit.** Click `Sign in` with empty fields. Native `required` prevents navigation; URL stays `/login`.
- **Invalid credentials (API up).** Fill Email `verify-not-a-user@example.com` and Password `wrong-password-verify`, click `Sign in`. Wait until the button is no longer `Signing in…`. An error region contains `Invalid credentials` or the API error message. URL stays `/login`.
- **API down.** Stop only the API, not the dashboard. Submit any email/password. Error text `Cannot reach the server. Check your connection.` If you cannot isolate the API, skip this sub-feature and record the skip.
- **Success (only with a known verify user).** Submit real credentials. Resulting heading is `Choose how to use Villa` at `/choose-plan`, unless `?next=` was set.
- **Proof.** `login.png`, `login.aria.txt`, and for invalid: `login-error.png` showing the red error box. `meta.json` feature id `sign-in`.

## Gotchas

- Successful login without `next` goes to `/choose-plan`, not `/dashboard`.
- `EMAIL_NOT_VERIFIED` switches the same page to heading `Verify your email` instead of `/choose-plan`.
- Admin `next=/admin` only stays on admin if `user.role === 'admin'`.
- Do not paste access tokens from `/login/success` into evidence; they are credentials.
- Dashboard `/api/auth/login` proxies to the API. A 200 dashboard with a dead API still fails this feature.
