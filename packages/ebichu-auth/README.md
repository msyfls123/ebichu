# @ebichu-cc/auth

Authentication SDK for the ebichu workspace: **centralized login + a session
cookie shared across `*.ebichu.cc` + a single D1 database**.

- `login.ebichu.cc` (see `apps/ebichu-login`) owns register/login/logout and is
  the only worker that writes the cookie.
- `ebichu.cc`, `editor.ebichu.cc`, … only read the cookie and verify it against
  the same D1 database — no HTTP call to the login worker, no JWT exchange.
- D1 database: **`auth`**. Sessions are opaque random tokens; D1 only stores
  `sha256(token)`.

ESM-only, zero runtime dependencies apart from an optional `hono` peer.

## Layers

| Entry | Contents | Framework/DB coupling |
| --- | --- | --- |
| `@ebichu-cc/auth` | core: register/login/verify/sessions, PBKDF2, tokens, repository ports, shared cookie config | none |
| `@ebichu-cc/auth/d1` | D1 implementations of the repository ports | Cloudflare D1 |
| `@ebichu-cc/auth/hono` | `attach` / `require` / `csrf` middlewares (cookie + bearer) | Hono 4 |
| `@ebichu-cc/auth/client` | browser `authFetch` / `authJson` helpers | none (browser) |

The core never touches HTTP, cookies or `D1Database`, so the same logic can be
reused with another framework or database adapter later.

## Setup

```sh
# Once per Cloudflare account: create the shared database, then paste the id
# into wrangler.jsonc (`d1_databases[0].database_id`).
pnpm --filter @ebichu-cc/auth db:create

# Apply the schema owned by this package.
pnpm --filter @ebichu-cc/auth db:migrate          # local (shared dev state)
pnpm --filter @ebichu-cc/auth db:migrate:remote   # remote
```

Migrations live in `migrations/` and are the single source of truth for
`users` / `sessions`. Only this package applies them, local or remote: other
workers (including `@ebichu-cc/login`) bind the database but have no migration
configuration. `db:clean` wipes the shared local state directory.

Local migrations target `../../../.ebichu-state/v3`, the state directory shared
by every worker in this workspace (`astro dev`, `wrangler dev`), so applying the
schema once makes it visible to all of them and to sibling repositories that
point at the same path.

## Usage (any runtime)

```ts
import { createAuth } from "@ebichu-cc/auth";
import {
  createD1SessionRepository,
  createD1UserRepository,
} from "@ebichu-cc/auth/d1";

const auth = createAuth({
  users: createD1UserRepository(env.AUTH_DB),
  sessions: createD1SessionRepository(env.AUTH_DB),
});

const session = await auth.login({ email, password });
const verified = await auth.verify(session.token); // { user, session } | null
```

### Cookies

Cookie configuration lives at the package root (no Hono dependency). Use
`resolveSessionCookie` so every app reads and writes the same cookie in dev and
production:

```ts
import { resolveSessionCookie } from "@ebichu-cc/auth";

const cookie = resolveSessionCookie({
  dev: import.meta.env.DEV,
  domain: env.COOKIE_DOMAIN, // "" omits Domain (current host only)
});
```

- production: `__Secure-ebichu_session; Path=/; HttpOnly; Secure; SameSite=Lax`
  plus `Domain=ebichu.cc` only when `domain` is passed (the default is
  host-only, so non-`ebichu.cc` projects never inherit that domain)
- dev: `ebichu_session` on the current host, no `Secure` (the `__Secure-`
  prefix requires HTTPS). Cookies ignore ports, so `localhost:4321` and
  `localhost:4322` share it.

`DEFAULT_SESSION_COOKIE`, `DEV_SESSION_COOKIE` and `SESSION_COOKIE_NAME` are
also exported for lower-level use. Hono apps get the same config through
`@ebichu-cc/auth/hono`.

## Local development across projects

To use the login session from another local project (e.g. `localhost:4322`
while the login app runs on `localhost:4321`), all of the following must line
up:

1. **Same local D1 state.** Point every Cloudflare dev server at one directory:

   ```ts
   // astro.config.mjs
   adapter: cloudflare({ persistState: { path: "../../../.ebichu-state" } })
   ```

   ```sh
   # plain Worker
   wrangler dev --persist-to ../../../.ebichu-state
   ```

   The path may differ per project but must resolve to the same directory, and
   every `wrangler.jsonc` must use the same `database_id`.

2. **Same schema, applied once.** Only `@ebichu-cc/auth` runs migrations:

   ```sh
   pnpm --filter @ebichu-cc/auth db:migrate   # writes to the shared state
   ```

3. **Same cookie config.** Use the resolver instead of hardcoding names:

   ```ts
   import { resolveSessionCookie } from "@ebichu-cc/auth";

   const cookie = resolveSessionCookie({ dev: import.meta.env.DEV });
   // dev: ebichu_session, host-only, no Secure, HttpOnly, SameSite=Lax
   // prod: __Secure-ebichu_session, Secure (host-only; pass domain to share)
   ```

   Hono integration:

   ```ts
   const sdk = createHonoAuth({
     getAuth,
     cookie: resolveSessionCookie({ dev: true }),
   });
   ```

   Astro pages: `Astro.cookies.get(cookie.name)?.value`, then
   `auth.verify(token)`.

4. **Same hostname.** Cookies ignore ports, so `localhost:4321` and
   `localhost:4322` share them — but `localhost` and `127.0.0.1` are different
   hosts and do not.

5. **Origin rules.** Server-rendered requests and same-origin `fetch` carry the
   cookie automatically. A page on one port calling another port is a
   cross-origin request: it needs `credentials: "include"` (or
   `authFetch`) and CORS headers on the target. Prefer letting each project
   verify the shared cookie against D1 instead of proxying to the login worker.

Notes:

- `import.meta.env.DEV` is only true under `astro dev`. When running
  `wrangler dev` or `astro preview`, pass `dev: true` explicitly if you want
  the shared dev cookie.
- `resolveSessionCookie` returns host-only cookies when `dev` is true, so the
  session is also visible to `http://localhost:<any port>`.
- Two dev servers may write the same SQLite state directory; this is fine for
  development, but heavy concurrent writes can occasionally return
  `database is locked`.

## Usage (Hono)

```ts
import { Hono } from "hono";
import { createAuth } from "@ebichu-cc/auth";
import { createD1SessionRepository, createD1UserRepository } from "@ebichu-cc/auth/d1";
import { createHonoAuth } from "@ebichu-cc/auth/hono";

type Env = {
  Bindings: { AUTH_DB: D1Database };
  Variables: import("@ebichu-cc/auth/hono").AuthVariables;
};

const app = new Hono<Env>();

const getAuth = (c: { env: Env["Bindings"] }) =>
  createAuth({
    users: createD1UserRepository(c.env.AUTH_DB),
    sessions: createD1SessionRepository(c.env.AUTH_DB),
  });

const sdk = createHonoAuth<Env>({
  getAuth,
  allowedOrigins: [
    "https://login.ebichu.cc",
    "https://ebichu.cc",
    "https://editor.ebichu.cc",
  ],
});

app.post("/api/login", sdk.csrf, async (c) => {
  const session = await getAuth(c).login(await c.req.json());
  sdk.setSessionCookie(c, session); // Domain=ebichu.cc, HttpOnly, Secure, Lax
  return c.json({ user: session.user });
});

app.post("/api/logout", sdk.csrf, async (c) => {
  const token = sdk.readToken(c); // cookie or Authorization: Bearer
  if (token) await getAuth(c).logout(token);
  sdk.clearSessionCookie(c);
  return c.json({ success: true });
});
```

Read-only workers (`ebichu.cc`, `editor.ebichu.cc`) skip cookie writes:

```ts
app.use("*", sdk.attach);                       // public route, user if present
app.get("/api/me", sdk.require, (c) => c.json({ user: c.get("user") }));
```

`attach` and `require` accept `Authorization: Bearer <token>` as an alternative
to the session cookie (bearer wins if both are present) and populate the same
`user`/`session` context.

## Native mobile clients (Flutter)

Native clients use the same sessions and D1 database through bearer tokens.
On the Worker side, return the session as JSON instead of writing a cookie:

```ts
import { jsonSession } from "@ebichu-cc/auth/hono";

app.post("/api/login", sdk.csrf, async (c) => {
  const session = await getAuth(c).login(await c.req.json());
  return jsonSession(session); // { user, token, expiresAt }, no-store
});

app.post("/api/register", sdk.csrf, async (c) => {
  const session = await getAuth(c).register(await c.req.json());
  return jsonSession(session, 201);
});

app.post("/api/logout", sdk.csrf, async (c) => {
  const token = sdk.readToken(c);
  if (token) await getAuth(c).logout(token);
  sdk.clearSessionCookie(c);
  return c.json({ success: true });
});
```

`csrf` skips the `Origin` check for requests carrying a bearer header: native
clients send no browser `Origin`, and cross-site browser forms cannot set an
`Authorization` header. Cookie-authenticated mutations still go through the
Origin allowlist.

### HTTP contract

| Endpoint | Request | Response |
| --- | --- | --- |
| `POST /api/login` | `{ "email", "password" }` | `200` `{ user, token, expiresAt }` via `jsonSession` |
| `POST /api/register` | `{ "email", "password" }` | `201` `{ user, token, expiresAt }` via `jsonSession` |
| `GET /api/me` | `Authorization: Bearer <token>` | `200` `{ user }` or `401` |
| `POST /api/logout` | `Authorization: Bearer <token>` | `200` `{ "success": true }` |
| `POST /api/change-password` | bearer + `{ "currentPassword", "newPassword" }` | `200` fresh `{ user, token, expiresAt }` |

`AuthError` codes map to `400` (`invalid-email`, `weak-password`), `401`
(`invalid-credentials`, `invalid-session`) and `409` (`email-taken`).
`changePassword` revokes every session and returns a new token; clients must
store the new one.

### Flutter / Dart example

```dart
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

const baseUrl = 'https://login.ebichu.cc';
const storage = FlutterSecureStorage();

Future<Map<String, dynamic>> login(String email, String password) async {
  final response = await http.post(
    Uri.parse('$baseUrl/api/login'),
    headers: {'content-type': 'application/json'},
    body: jsonEncode({'email': email, 'password': password}),
  );
  if (response.statusCode != 200) {
    throw Exception((jsonDecode(response.body) as Map)['error']);
  }
  final payload = jsonDecode(response.body) as Map<String, dynamic>;
  await storage.write(key: 'session_token', value: payload['token'] as String);
  return payload;
}

Future<Map<String, dynamic>> fetchMe() async {
  final token = await storage.read(key: 'session_token');
  final response = await http.get(
    Uri.parse('$baseUrl/api/me'),
    headers: {'authorization': 'Bearer $token'},
  );
  if (response.statusCode == 401) {
    await storage.delete(key: 'session_token');
  }
  return jsonDecode(response.body) as Map<String, dynamic>;
}

Future<void> logout() async {
  final token = await storage.read(key: 'session_token');
  if (token != null) {
    await http.post(
      Uri.parse('$baseUrl/api/logout'),
      headers: {'authorization': 'Bearer $token'},
    );
  }
  await storage.delete(key: 'session_token');
}
```

Guidance for native clients:

- Store the token in platform secure storage (`flutter_secure_storage` →
  Keychain / Keystore), never in shared preferences or logs.
- Send it only over HTTPS as `Authorization: Bearer <token>`; clear it on
  `401` and route the user back to login.
- After `changePassword`, replace the stored token with the returned one — all
  previous tokens are revoked.
- Sessions expire after 30 days by default (`sessionTtlSeconds`); there is no
  refresh flow yet, so re-authenticate when `/api/me` returns `401`.
- Flutter Web can use the cookie flow; bearer works there too (the browser
  sends the header, so `csrf` passes).

## Usage (browser)

```ts
import { AuthRequestError, authJson } from "@ebichu-cc/auth/client";

// Same-origin call on any *.ebichu.cc worker
const { user } = await authJson<{ user: unknown }>("/api/me");

try {
  await authJson("/api/logout", { method: "POST" });
} catch (error) {
  if (error instanceof AuthRequestError && error.status === 401) {
    // session gone: send the user to login.ebichu.cc
  }
}
```

- **Same-origin** (`editor.ebichu.cc` page → its own `/api/*`): cookies are
  sent automatically; prefer this, i.e. every worker exposes its own `/api/me`.
- **Cross-subdomain** (`editor.ebichu.cc` → `login.ebichu.cc/api/*`): `authFetch`
  sets `credentials: "include"`, and the target must answer with an exact
  `Access-Control-Allow-Origin: https://editor.ebichu.cc` plus
  `Access-Control-Allow-Credentials: true` and handle `OPTIONS` preflights.
  `SameSite=Lax` is enough because `*.ebichu.cc` is the same site.
- The cookie is `HttpOnly`: never try to read it or move the token into
  `localStorage`; always ask `/api/me` instead.

## API

### Core

| Member | Description |
| --- | --- |
| `createAuth({ users, sessions, sessionTtlSeconds?, passwordIterations? })` | Builds an `Auth` from repository ports. |
| `auth.register({ email, password })` | Creates the user and returns an `AuthSession`. |
| `auth.login({ email, password })` | Verifies credentials and returns an `AuthSession`. |
| `auth.verify(token)` | Returns `{ user, session }`, or `null` when unknown/expired. |
| `auth.logout(token)` | Revokes one session; safe to repeat. |
| `auth.changePassword({ token, currentPassword, newPassword })` | Rotates the hash, revokes all sessions, returns a fresh session. |
| `auth.revokeAllSessions(userId)` | Forced sign-out for every device. |
| `auth.pruneExpiredSessions()` | Cleanup for a cron handler. |
| `hashPassword` / `verifyPassword` / `generateToken` / `hashToken` / `bearerToken` | Building blocks (`bearerToken` parses `Authorization: Bearer` headers). |
| `avatarFor(email)` / `avatarBgColor(email)` / `avatarInitial(email)` | Deterministic default avatar: palette color from an FNV-1a e-mail hash + uppercase initial. |

Failures throw `AuthError` with a stable `code`: `invalid-email`,
`weak-password`, `email-taken`, `invalid-credentials`, `invalid-session`.

### Default avatars

```ts
import { avatarFor } from "@ebichu-cc/auth";

const { bgColor, initial } = avatarFor(user.email);
// <div style={`background:${bgColor}`}>{initial}</div>
```

The color comes from `AVATAR_PALETTE` (all entries have WCAG AA contrast
against black text) and is stable for the same e-mail across every surface, so
login, main site and editor render identical avatars. UI components (React,
Astro, …) stay out of this package — they only consume these helpers.

### D1 (`@ebichu-cc/auth/d1`)

`createD1UserRepository(db)` and `createD1SessionRepository(db)` implement the
core ports and translate SQLite constraint errors into
`UniqueViolationError`.

### Hono (`@ebichu-cc/auth/hono`)

| Member | Description |
| --- | --- |
| `createHonoAuth({ getAuth, cookie?, allowedOrigins? })` | Returns `attach`, `require`, `csrf`, `setSessionCookie`, `clearSessionCookie`, `readToken`, `setAuthContext`. |
| `attach` | Sets `user`/`session` from a valid cookie or bearer token; never rejects. |
| `require` | Same, but responds `401 {"error":"Unauthorized"}` without a session. |
| `csrf` | Rejects cookie-authenticated unsafe methods whose `Origin` is not in `allowedOrigins`; requests with an `Authorization: Bearer` header pass. |
| `readToken(c)` | Raw token from `Authorization: Bearer` (preferred) or the session cookie. |
| `setAuthContext(c, { user, session? })` | Populates the context without writing a cookie. |
| `jsonSession(session, status?)` | JSON `{ user, token, expiresAt }` with `Cache-Control: no-store`, for native clients. |

## Schema

```sql
users(id, email UNIQUE, password_hash, password_salt, created_at, updated_at)
sessions(id, user_id, token_hash UNIQUE, expires_at, created_at, last_used_at)
```

Times are Unix **seconds**. E-mails are lower-cased and trimmed. Sessions carry
a random 256-bit token in the cookie; `token_hash` stores its SHA-256, so a
database leak cannot be replayed. `last_used_at` is refreshed at most every
five minutes to limit writes.

## Security notes

- `__Secure-` allows `Domain=ebichu.cc`; `__Host-` does not, so it cannot be
  used for a shared cookie.
- `SameSite=Lax` does **not** stop cross-subdomain CSRF: `evil.ebichu.cc` is
  the same site as `editor.ebichu.cc`. Always guard mutating routes (Hono:
  `sdk.csrf`; Astro: `src/middleware.ts`), never mutate state on GET, and keep
  every subdomain HTTPS-only and free of third-party-controlled content.
- Passwords use PBKDF2-SHA-256 with 10,000 iterations by default. Workerd's
  WebCrypto rejects counts above 100,000, so raise `passwordIterations` (or the
  login worker's `PASSWORD_ITERATIONS` var) up to 100,000 when your CPU budget
  allows. The count is embedded in each hash, so it can be raised without
  invalidating rows.
- Login performs an equivalent hash for unknown e-mails to avoid account
  enumeration through timing.
- Password changes revoke every session and issue a new one.
- Native clients must keep bearer tokens in platform secure storage
  (Keychain / Keystore) and send them only over HTTPS; never log them or put
  them in `localStorage` on the web. Bearer-authenticated requests bypass the
  `Origin` CSRF check, which is safe because cross-site browser forms cannot
  set an `Authorization` header.

## Testing

```sh
pnpm --filter @ebichu-cc/auth test
```

Tests run inside `workerd` against a real local D1 instance
(`@cloudflare/vitest-plugin`), applying `migrations/` before each file.
