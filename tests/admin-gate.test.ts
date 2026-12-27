/**
 * Admin access rules. The browser flag is only a display hint; these checks are the ones that protect data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getRequestUser: vi.fn(),
  getSupabaseAdmin: vi.fn(),
  aalFromAccessToken: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.getRequestUser,
  getSupabaseAdmin: mocks.getSupabaseAdmin,
}));

vi.mock("@/lib/aal", () => ({ aalFromAccessToken: mocks.aalFromAccessToken }));

import { adminAllowlist, isAllowlistedAdminEmail, isServerAdmin } from "@/lib/admin-allowlist";
import { hasAdminFlag } from "@/lib/admin";
import { requireAdmin } from "@/lib/admin-server";

const ORIGINAL = process.env.ADMIN_EMAILS;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ADMIN_EMAILS;
  else process.env.ADMIN_EMAILS = ORIGINAL;
});

describe("admin allowlist parsing", () => {
  it("reads a comma-separated list, trimming and ignoring case and blank entries", () => {
    expect(adminAllowlist(" Owner@Example.com , ,second@example.com ")).toEqual(["owner@example.com", "second@example.com"]);
  });

  it("is empty when unset, so nobody is an admin (fails closed)", () => {
    expect(adminAllowlist(undefined)).toEqual([]);
    expect(adminAllowlist("")).toEqual([]);
    expect(isAllowlistedAdminEmail("owner@example.com", "")).toBe(false);
  });

  it("matches listed emails regardless of case, and refuses unlisted or missing ones", () => {
    expect(isAllowlistedAdminEmail("OWNER@example.com", "owner@example.com")).toBe(true);
    expect(isAllowlistedAdminEmail("someone@example.com", "owner@example.com")).toBe(false);
    expect(isAllowlistedAdminEmail(null, "owner@example.com")).toBe(false);
  });
});

describe("admin role flag", () => {
  it("is set only by an exact role value", () => {
    expect(hasAdminFlag({ role: "admin" })).toBe(true);
    expect(hasAdminFlag({ role: "viewer" })).toBe(false);
    expect(hasAdminFlag({ role: true })).toBe(false);
    expect(hasAdminFlag(undefined)).toBe(false);
  });
});

describe("isServerAdmin needs both the role flag and the server list", () => {
  beforeEach(() => {
    process.env.ADMIN_EMAILS = "owner@example.com";
  });

  it("allows a listed email with the role flag", () => {
    expect(isServerAdmin({ email: "owner@example.com", app_metadata: { role: "admin" } })).toBe(true);
  });

  it("refuses a listed email without the role flag", () => {
    expect(isServerAdmin({ email: "owner@example.com", app_metadata: {} })).toBe(false);
  });

  it("refuses the role flag on an unlisted email", () => {
    expect(isServerAdmin({ email: "other@example.com", app_metadata: { role: "admin" } })).toBe(false);
  });

  it("refuses when there is no user", () => {
    expect(isServerAdmin(null)).toBe(false);
    expect(isServerAdmin(undefined)).toBe(false);
  });
});

describe("requireAdmin gate", () => {
  const admin = { from: vi.fn() };
  const owner = { id: "owner-id", email: "owner@example.com", app_metadata: { role: "admin" } };
  const req = () => new Request("https://app.example/api/admin/users", { method: "GET", headers: { authorization: "Bearer t" } });

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.ADMIN_EMAILS = "owner@example.com";
    mocks.getSupabaseAdmin.mockReturnValue(admin);
    mocks.getRequestUser.mockResolvedValue({ configured: true, user: owner, token: "t" });
    mocks.aalFromAccessToken.mockReturnValue("aal2");
  });

  it("lets the flagged, listed, MFA-verified owner through", async () => {
    const result = await requireAdmin(req());
    expect("error" in result).toBe(false);
  });

  it("refuses a user who lost the role flag", async () => {
    mocks.getRequestUser.mockResolvedValue({ configured: true, user: { ...owner, app_metadata: {} }, token: "t" });
    const result = await requireAdmin(req());
    expect("error" in result && result.error.status).toBe(403);
  });

  it("refuses when the server list is empty, even with the flag", async () => {
    process.env.ADMIN_EMAILS = "";
    const result = await requireAdmin(req());
    expect("error" in result && result.error.status).toBe(403);
  });

  it("asks for the authenticator code when the session is not MFA-verified", async () => {
    mocks.aalFromAccessToken.mockReturnValue("aal1");
    const result = await requireAdmin(req());
    expect("error" in result && result.error.status).toBe(403);
  });

  it("blocks cross-site cookie writes before checking credentials", async () => {
    const crossSite = new Request("https://app.example/api/admin/users", {
      method: "POST",
      headers: { cookie: "sb=session", origin: "https://evil.example" },
    });
    const result = await requireAdmin(crossSite);
    expect("error" in result && result.error.status).toBe(403);
    expect(mocks.getRequestUser).not.toHaveBeenCalled();
  });
});
