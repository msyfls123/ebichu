import { describe, expect, it } from "vitest";
import {
  DEFAULT_SESSION_COOKIE,
  DEV_SESSION_COOKIE,
  resolveSessionCookie,
} from "../src/index.js";

describe("resolveSessionCookie", () => {
  it("uses the dev cookie over plain HTTP", () => {
    const cookie = resolveSessionCookie({ dev: true });

    expect(cookie).toEqual(DEV_SESSION_COOKIE);
    expect(cookie.name).toBe("ebichu_session");
    expect(cookie.domain).toBeUndefined();
    expect(cookie.secure).toBe(false);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Lax");
  });

  it("defaults to the shared parent domain", () => {
    expect(resolveSessionCookie()).toEqual(DEFAULT_SESSION_COOKIE);
    expect(resolveSessionCookie({}).domain).toBe("ebichu.cc");
  });

  it("omits the domain for an empty override", () => {
    expect(resolveSessionCookie({ domain: "" }).domain).toBeUndefined();
  });

  it("trims and accepts a custom domain", () => {
    expect(resolveSessionCookie({ domain: " example.com " }).domain).toBe(
      "example.com",
    );
  });

  it("returns a fresh object so callers can mutate it safely", () => {
    expect(resolveSessionCookie({ dev: true })).not.toBe(DEV_SESSION_COOKIE);
    expect(resolveSessionCookie()).not.toBe(DEFAULT_SESSION_COOKIE);
  });
});
