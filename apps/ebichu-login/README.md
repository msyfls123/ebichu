# @ebichu-cc/login

Astro SSR worker for `login.ebichu.cc`. Writes the shared session cookie and
delegates all auth logic to `@ebichu-cc/auth`.

## Endpoints

| Route | Description |
| --- | --- |
| `GET /` | Session status for the current cookie. |
| `GET /login?return_to=…` | Login form (redirects when already signed in). |
| `GET /register?return_to=…` | Registration form. |
| `POST /api/register` | `{ email, password }` → 201 + session cookie. |
| `POST /api/login` | `{ email, password }` → 200 + session cookie. |
| `POST /api/logout` | Revokes the session and clears the cookie. |
| `GET /api/me` | `{ user, session }` for the current cookie, or 401. |

`return_to` must resolve to `login.ebichu.cc` or an allow-listed Ebichu host
(see [Allowed origins](#allowed-origins)); anything else falls back to `/`.
Unsafe methods are rejected when the `Origin` header is missing or foreign.

## Allowed origins

`return_to` targets and the `Origin` check for unsafe methods share one
allowlist, configured in `wrangler.jsonc`:

```jsonc
"ALLOWED_ORIGINS": "https://ebichu.cc,https://*.ebichu.cc"
```

- Comma-separated origins; empty or malformed entries are ignored.
- `https://*.ebichu.cc` matches any subdomain at any depth, but **not** the
  apex `ebichu.cc` — list the apex separately.
- Matching is scheme + host only: `http://` or an explicit port does not match
  an `https://` rule.
- If the var is missing, the in-code fallback is
  `https://ebichu.cc,https://login.ebichu.cc,https://editor.ebichu.cc`.
- `astro dev` additionally accepts `http://localhost:<port>` for `return_to`.

The allowlist also drives the CSRF `Origin` check, so adding a subdomain here
lets it call the login API cross-origin. `*.ebichu.cc` therefore trusts every
subdomain: keep subdomains HTTPS-only and never host user-controlled content
on them.

## Local development

```sh
pnpm install
pnpm --filter @ebichu-cc/auth build
pnpm --filter @ebichu-cc/auth db:migrate   # schema is owned by the auth package
pnpm --filter @ebichu-cc/login dev         # http://localhost:4321
```

`astro dev` runs on `workerd` via the Cloudflare Vite plugin, so `AUTH_DB` is a
real local D1 binding. In dev the cookie is host-scoped, unprefixed and
non-secure (`ebichu_session`) because `__Secure-` requires HTTPS.

Local state lives in `../../../.ebichu-state/v3` (`persistState` in
`astro.config.mjs`) so sibling workers in other repositories can share the same
local D1. `@ebichu-cc/auth`'s `db:migrate` and this worker's smoke test target
the same directory; this package has no migration configuration of its own.

Sibling apps should call `resolveSessionCookie({ dev })` from `@ebichu-cc/auth`
instead of hardcoding the dev cookie name, so they read the same
`ebichu_session` cookie. Cookies are not port-scoped, so `localhost:4321` and
`localhost:4322` share the login state as long as both use `localhost` and the
same D1 state. See the `@ebichu-cc/auth` README section "Local development
across projects" for the full checklist.

Production cookies use `@ebichu-cc/auth`'s defaults:
`__Secure-ebichu_session; Domain=<COOKIE_DOMAIN>; Path=/; HttpOnly; Secure;
SameSite=Lax; Max-Age=30d`. Set `COOKIE_DOMAIN=""` in `wrangler.jsonc` vars to
scope the cookie to the current host (e.g. a preview deployment).

`PASSWORD_ITERATIONS` (also a `vars` entry) controls the PBKDF2 work factor for
new password hashes. workerd rejects counts above 100000; raise it up to that
cap when your Workers CPU budget allows.

## Deployment

```sh
pnpm --filter @ebichu-cc/login types   # regenerate worker-configuration.d.ts
pnpm --filter @ebichu-cc/login deploy  # astro build && wrangler deploy
```

`wrangler.jsonc` declares the `AUTH_DB` D1 binding (database `auth`, id
already configured) and the `login.ebichu.cc` custom domain. Migrations are
not configured here: the schema is owned by `@ebichu-cc/auth`, and the deploy
workflow applies it from that package before deploying.

CI (`.github/workflows/release.yml`) runs this on every push to `main` after
the SDK is published.

## Smoke test

```sh
pnpm --filter @ebichu-cc/login smoke
```

Builds the worker, applies the auth package's migrations to the shared local
state, boots `wrangler dev`, then
exercises register → `/api/me` → wrong password → login → logout → origin
guard against the real runtime.
