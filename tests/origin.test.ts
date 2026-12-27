import { afterEach, describe, expect, it, vi } from "vitest";
import { isCrossSiteCookieSession, isCrossSiteWrite } from "@/lib/origin";

const SITE = "https://simplyfit.example";

function req(method: string, headers: Record<string, string> = {}) {
  return new Request(`${SITE}/api/account/delete`, { method, headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("cross-site write check", () => {
  it("never blocks reads", () => {
    expect(isCrossSiteWrite(req("GET", { cookie: "a=1", origin: "https://evil.example" }))).toBe(false);
  });

  it("does not affect requests without cookies (nothing for a browser to forge)", () => {
    expect(isCrossSiteWrite(req("POST", { origin: "https://evil.example" }))).toBe(false);
  });

  it("does not affect token-authenticated requests", () => {
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", authorization: "Bearer abc", origin: "https://evil.example" }))).toBe(false);
  });

  it("allows a cookie-authenticated write from this site", () => {
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", origin: SITE }))).toBe(false);
    expect(isCrossSiteWrite(req("PATCH", { cookie: "a=1", origin: SITE }))).toBe(false);
  });

  it("blocks a cookie-authenticated write from another site", () => {
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", origin: "https://evil.example" }))).toBe(true);
  });

  it("blocks a cookie-authenticated write with no Origin header", () => {
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1" }))).toBe(true);
  });

  it("blocks a sandboxed or opaque origin ('null')", () => {
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", origin: "null" }))).toBe(true);
  });

  it("also allows the configured public site URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.simplyfit.example/some/path");
    const configured = new Request("https://internal.host/api/account/delete", {
      method: "POST",
      headers: { cookie: "a=1", origin: "https://www.simplyfit.example" },
    });
    expect(isCrossSiteWrite(configured)).toBe(false);
  });

  it("ignores a malformed configured site URL rather than crashing", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not a url");
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", origin: "https://evil.example" }))).toBe(true);
    expect(isCrossSiteWrite(req("POST", { cookie: "a=1", origin: SITE }))).toBe(false);
  });
});

describe("cross-site cookie session reads", () => {
  it("allows bearer-authenticated export calls from any origin", () => {
    const request = new Request(`${SITE}/api/account/export`, {
      method: "GET",
      headers: { cookie: "a=1", authorization: "Bearer tok", origin: "https://evil.example" },
    });
    expect(isCrossSiteCookieSession(request)).toBe(false);
  });

  it("blocks cross-site navigation that still sends session cookies", () => {
    const request = new Request(`${SITE}/api/account/export`, {
      method: "GET",
      headers: { cookie: "a=1", "sec-fetch-site": "cross-site" },
    });
    expect(isCrossSiteCookieSession(request)).toBe(true);
  });

  it("allows same-origin cookie export and cookie-less probes", () => {
    expect(
      isCrossSiteCookieSession(
        new Request(`${SITE}/api/account/export`, { headers: { cookie: "a=1", "sec-fetch-site": "same-origin" } }),
      ),
    ).toBe(false);
    expect(isCrossSiteCookieSession(new Request(`${SITE}/api/account/export`))).toBe(false);
  });
});
