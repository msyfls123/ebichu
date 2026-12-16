import type { Context, Env, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

import type { Auth } from "../core/auth.js";
import type {
  AuthSession,
  AuthSessionRecord,
  AuthUser,
  VerifiedSession,
} from "../core/types.js";
import { bearerToken } from "../core/tokens.js";
import { DEFAULT_SESSION_COOKIE, SESSION_COOKIE_NAME } from "../cookie.js";
import type {
  ResolvedSessionCookie,
  SessionCookieConfig,
} from "../cookie.js";

/**
 * Hono integration: session cookie handling plus middlewares that resolve the
 * caller from either the shared cookie (web) or an `Authorization: Bearer`
 * header (native/mobile clients). Only the login worker writes the cookie;
 * every other worker reads it.
 *
 * Because the cookie can be scoped to a parent domain (`Domain=ebichu.cc`),
 * all `*.ebichu.cc` workers receive it and can verify the session against the
 * same D1 database without calling the login worker.
 */

export { bearerToken, DEFAULT_SESSION_COOKIE, SESSION_COOKIE_NAME };
export type { ResolvedSessionCookie, SessionCookieConfig };

/** Variables the middlewares set on the Hono context. */
export interface AuthVariables {
  user?: AuthUser;
  session?: AuthSessionRecord;
}

export interface HonoAuthOptions<E extends Env = Env> {
  /** Returns (or builds) the `Auth` service for the current request. */
  getAuth: (c: Context<E>) => Auth;
  /** Overrides for the shared session cookie. */
  cookie?: SessionCookieConfig;
  /**
   * When provided, cookie-authenticated unsafe methods
   * (POST/PUT/PATCH/DELETE) must carry a matching `Origin`. Requests carrying
   * an `Authorization: Bearer` header are exempt: browser forms cannot set
   * that header, so they are not CSRF-able.
   */
  allowedOrigins?: Iterable<string>;
}

export interface HonoAuth<E extends Env = Env> {
  /**
   * Attaches `user`/`session` when a valid cookie or bearer token is present
   * and always continues the chain. Use it on routes that render both states.
   */
  attach: MiddlewareHandler<E>;
  /**
   * Requires a valid session from the cookie or bearer token; responds `401`
   * otherwise.
   */
  require: MiddlewareHandler<E>;
  /**
   * Rejects cookie-authenticated unsafe requests from unknown origins; bearer
   * requests pass. No-op without `allowedOrigins`.
   */
  csrf: MiddlewareHandler<E>;
  /** Writes the session cookie (web login worker only). */
  setSessionCookie(c: Context<E>, session: { token: string; expiresAt: number }): void;
  /** Clears the session cookie. */
  clearSessionCookie(c: Context<E>): void;
  /**
   * Raw session token from the request: `Authorization: Bearer` wins over the
   * session cookie. Useful for logout routes that must revoke the token.
   */
  readToken(c: Context<E>): string | undefined;
  /**
   * Sets `user`/`session` on the Hono context without writing a cookie, e.g.
   * after a manual verification or for a JSON-only login response.
   */
  setAuthContext(
    c: Context<E>,
    auth: { user: AuthUser; session?: AuthSessionRecord },
  ): void;
}

/**
 * JSON payload for native clients: `{ user, token, expiresAt }`.
 *
 * Opt-in alternative to `setSessionCookie`: return this from login/register
 * (or change-password) routes for mobile clients, which store the token in
 * platform secure storage and send it as `Authorization: Bearer <token>`.
 */
export function jsonSession(session: AuthSession, status = 200): Response {
  return new Response(JSON.stringify(session), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type VariablesContext = Context<{ Variables: AuthVariables }>;

function cookieAttributes(config: ResolvedSessionCookie) {
  return {
    path: config.path,
    secure: config.secure,
    httpOnly: config.httpOnly,
    sameSite: config.sameSite,
    ...(config.domain === undefined ? {} : { domain: config.domain }),
  };
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function createHonoAuth<E extends Env = Env>(
  options: HonoAuthOptions<E>,
): HonoAuth<E> {
  const cookie: ResolvedSessionCookie = { ...DEFAULT_SESSION_COOKIE, ...options.cookie };
  const allowedOrigins = options.allowedOrigins
    ? new Set(options.allowedOrigins)
    : null;

  function asVariables(c: Context<E>): VariablesContext {
    return c as unknown as VariablesContext;
  }

  function requestToken(
    c: Context<E>,
  ): { token: string; via: "bearer" | "cookie" } | undefined {
    const bearer = bearerToken(c.req.header("authorization"));
    if (bearer) {
      return { token: bearer, via: "bearer" };
    }
    const cookieToken = getCookie(c, cookie.name);
    if (cookieToken) {
      return { token: cookieToken, via: "cookie" };
    }
    return undefined;
  }

  async function resolve(c: Context<E>): Promise<VerifiedSession | null> {
    const extracted = requestToken(c);
    if (!extracted) {
      return null;
    }
    return options.getAuth(c).verify(extracted.token);
  }

  function remember(c: Context<E>, verified: VerifiedSession): void {
    const variables = asVariables(c);
    variables.set("user", verified.user);
    variables.set("session", verified.session);
  }

  const attach = createMiddleware<E>(async (c, next) => {
    const verified = await resolve(c);
    if (verified) {
      remember(c, verified);
    }
    await next();
  });

  const require = createMiddleware<E>(async (c, next) => {
    if (!asVariables(c).get("user")) {
      const verified = await resolve(c);
      if (!verified) {
        return c.json({ error: "Unauthorized" }, 401);
      }
      remember(c, verified);
    }
    await next();
  });

  const csrf = createMiddleware<E>(async (c, next) => {
    if (allowedOrigins && UNSAFE_METHODS.has(c.req.method)) {
      // Bearer tokens come from native clients without a browser Origin, and
      // cross-site forms cannot set an Authorization header, so only
      // cookie-authenticated requests go through the Origin allowlist.
      const hasBearer = bearerToken(c.req.header("authorization")) !== undefined;
      if (!hasBearer) {
        const origin = c.req.header("Origin");
        if (!origin || !allowedOrigins.has(origin)) {
          return c.json({ error: "Forbidden origin" }, 403);
        }
      }
    }
    await next();
  });

  return {
    attach,
    require,
    csrf,

    setSessionCookie(c, session) {
      setCookie(c, cookie.name, session.token, {
        ...cookieAttributes(cookie),
        maxAge: Math.max(0, session.expiresAt - nowInSeconds()),
      });
    },

    clearSessionCookie(c) {
      deleteCookie(c, cookie.name, cookieAttributes(cookie));
    },

    readToken(c) {
      return requestToken(c)?.token;
    },

    setAuthContext(c, auth) {
      const variables = asVariables(c);
      variables.set("user", auth.user);
      if (auth.session) {
        variables.set("session", auth.session);
      }
    },
  };
}
