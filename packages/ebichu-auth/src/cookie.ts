/**
 * Session cookie configuration shared by all framework integrations.
 *
 * Deliberately free of framework imports so non-Hono apps (Astro, Express, …)
 * can import it straight from the package root.
 *
 * `__Secure-` allows a parent `Domain`, unlike `__Host-`, which is why the
 * cookie can be shared by every `*.ebichu.cc` worker.
 */

export const SESSION_COOKIE_NAME = "__Secure-ebichu_session";

export interface SessionCookieConfig {
  /** Cookie name. Defaults to {@link SESSION_COOKIE_NAME}. */
  name?: string;
  /**
   * Parent domain, e.g. `ebichu.cc`, so every subdomain shares the cookie.
   * Leave `undefined` in local development to scope it to the current host.
   */
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export type ResolvedSessionCookie = {
  name: string;
  domain: string | undefined;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: "Strict" | "Lax" | "None";
};

export const DEFAULT_SESSION_COOKIE: Readonly<ResolvedSessionCookie> = {
  name: SESSION_COOKIE_NAME,
  domain: "ebichu.cc",
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "Lax",
};

/**
 * Cookie used during local development (`astro dev`, `wrangler dev`) over
 * plain HTTP on localhost. The `__Secure-` prefix requires `Secure`, so dev
 * uses a host-scoped, unprefixed cookie instead. Because cookies ignore ports,
 * every localhost port (e.g. 4321 and 4322) shares it.
 */
export const DEV_SESSION_COOKIE: Readonly<ResolvedSessionCookie> = {
  ...DEFAULT_SESSION_COOKIE,
  name: "ebichu_session",
  domain: undefined,
  secure: false,
};

export interface SessionCookieOptions {
  /** Local development over plain HTTP: unprefixed, host-scoped, non-secure. */
  dev?: boolean;
  /**
   * Parent domain used in production. Defaults to `ebichu.cc`; pass an empty
   * string to omit the `Domain` attribute and scope the cookie to the current
   * host.
   */
  domain?: string;
}

/**
 * Resolves the session cookie for the current environment. Use it in every
 * app that reads or writes the shared cookie so local dev and production stay
 * consistent (same name in dev, same parent domain in production).
 */
export function resolveSessionCookie(
  options: SessionCookieOptions = {},
): ResolvedSessionCookie {
  if (options.dev) {
    return { ...DEV_SESSION_COOKIE };
  }

  const domain = options.domain?.trim();
  return {
    ...DEFAULT_SESSION_COOKIE,
    domain:
      domain === undefined
        ? DEFAULT_SESSION_COOKIE.domain
        : domain === ""
          ? undefined
          : domain,
  };
}
