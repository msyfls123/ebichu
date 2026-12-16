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

  it("is host-only by default", () => {
    expect(resolveSessionCookie()).toEqual(DEFAULT_SESSION_COOKIE);
    expect(DEFAULT_SESSION_COOKIE.domain).toBeUndefined();
    expect(resolveSessionCookie({}).domain).toBeUndefined();
  });

  it("omits the domain for an empty override", () => {
    expect(resolveSessionCookie({ domain: "" }).domain).toBeUndefined();
  });

  it("trims and accepts a custom domain", () => {
    expect(resolveSessionCookie({ domain: " example.com " }).domain).toBe(
      "example.com",
    );
  });

  it("supports custom cookie names in both modes", () => {
    expect(resolveSessionCookie({ name: "sid" }).name).toBe("sid");
    expect(resolveSessionCookie({ dev: true, name: "dev_sid" }).name).toBe(
      "dev_sid",
    );
  });

  it("returns a fresh object so callers can mutate it safely", () => {
    expect(resolveSessionCookie({ dev: true })).not.toBe(DEV_SESSION_COOKIE);
    expect(resolveSessionCookie()).not.toBe(DEFAULT_SESSION_COOKIE);
  });
});
