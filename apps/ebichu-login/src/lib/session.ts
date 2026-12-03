import { resolveSessionCookie } from "@ebichu-cc/auth";
import type { AuthSession, ResolvedSessionCookie } from "@ebichu-cc/auth";
import type { AstroCookies } from "astro";
import { env } from "cloudflare:workers";

function sessionCookie(): ResolvedSessionCookie {
  // Shared with every worker in the workspace: dev uses `ebichu_session` on
  // the current host, production uses `__Secure-ebichu_session` on
  // `COOKIE_DOMAIN` (set to "" to scope it to the current host).
  return resolveSessionCookie({
    dev: import.meta.env.DEV,
    domain: env.COOKIE_DOMAIN,
  });
}

function attributes(cookie: ResolvedSessionCookie) {
  return {
    path: cookie.path,
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    sameSite: cookie.sameSite.toLowerCase() as "lax" | "strict" | "none",
    ...(cookie.domain === undefined ? {} : { domain: cookie.domain }),
  };
}

export function setSessionCookie(
  cookies: AstroCookies,
  session: AuthSession,
): void {
  const cookie = sessionCookie();
  cookies.set(cookie.name, session.token, {
    ...attributes(cookie),
    maxAge: Math.max(0, session.expiresAt - Math.floor(Date.now() / 1000)),
  });
}

export function clearSessionCookie(cookies: AstroCookies): void {
  const cookie = sessionCookie();
  cookies.delete(cookie.name, attributes(cookie));
}

export function readSessionToken(cookies: AstroCookies): string | undefined {
  return cookies.get(sessionCookie().name)?.value;
}
