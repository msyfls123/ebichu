import { env } from "cloudflare:workers";

export const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Comma-separated allowlist used when `ALLOWED_ORIGINS` is not configured.
 * Entries are origins; `https://*.ebichu.cc` matches any subdomain (but not
 * the apex, which must be listed separately).
 */
export const DEFAULT_ALLOWED_ORIGINS =
  "https://ebichu.cc,https://login.ebichu.cc,https://editor.ebichu.cc";

export interface AllowedOriginRule {
  protocol: string;
  host: string;
  wildcard: boolean;
}

const ORIGIN_PATTERN = /^(https?):\/\/(\*\.)?([a-z0-9.-]+)$/i;

/** Parses the `ALLOWED_ORIGINS` var; malformed entries are ignored. */
export function parseAllowedOrigins(value: string | undefined): AllowedOriginRule[] {
  const source = value ?? DEFAULT_ALLOWED_ORIGINS;
  const rules: AllowedOriginRule[] = [];

  for (const entry of source.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    const match = ORIGIN_PATTERN.exec(trimmed);
    if (!match) {
      continue;
    }
    const [, scheme, wildcard, host] = match;
    if (!scheme || !host) {
      continue;
    }
    rules.push({
      protocol: `${scheme.toLowerCase()}:`,
      host: host.toLowerCase(),
      wildcard: wildcard !== undefined,
    });
  }

  return rules;
}

/** True when `origin` matches an exact rule or a `*.host` wildcard rule. */
export function matchesAllowedOrigin(
  origin: string,
  rules: AllowedOriginRule[],
): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.port !== "") {
    return false;
  }

  const host = url.hostname.toLowerCase();
  return rules.some((rule) => {
    if (rule.protocol !== url.protocol) {
      return false;
    }
    return rule.wildcard ? host.endsWith(`.${rule.host}`) : host === rule.host;
  });
}

function allowedOrigins(): AllowedOriginRule[] {
  return parseAllowedOrigins(env.ALLOWED_ORIGINS);
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * `SameSite=Lax` treats every `*.ebichu.cc` host as the same site, so it does
 * not stop cross-subdomain CSRF. Unsafe requests must therefore carry an
 * acceptable `Origin`.
 */
export function isAllowedOrigin(request: Request, self: URL): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return false;
  }
  const normalized = origin.toLowerCase();
  if (normalized === self.origin.toLowerCase()) {
    return true;
  }
  if (matchesAllowedOrigin(origin, allowedOrigins())) {
    return true;
  }
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && isLocalHost(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Only same-origin paths or explicitly allow-listed Ebichu hosts are valid
 * post-login destinations, which prevents open redirects.
 */
export function safeReturnTo(value: string | null, fallback = "/"): string {
  if (!value) {
    return fallback;
  }
  try {
    const url = new URL(value, "https://login.ebichu.cc");
    if (url.origin === "https://login.ebichu.cc") {
      return `${url.pathname}${url.search}${url.hash}`;
    }
    if (url.protocol === "https:" && matchesAllowedOrigin(url.origin, allowedOrigins())) {
      return url.toString();
    }
    if (import.meta.env.DEV && url.protocol === "http:" && isLocalHost(url.hostname)) {
      return url.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}
