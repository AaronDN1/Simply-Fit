import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listHostedUsers: vi.fn(),
  hostedUserDetail: vi.fn(),
  setHostedAccess: vi.fn(),
}));

vi.mock("@/lib/admin-server", () => ({
  requireAdmin: mocks.requireAdmin,
  listHostedUsers: mocks.listHostedUsers,
  hostedUserDetail: mocks.hostedUserDetail,
  setHostedAccess: mocks.setHostedAccess,
}));

vi.mock("@/lib/admin-audit", () => ({
  auditedAdminAction: async (
    _admin: unknown,
    _user: unknown,
    _action: string,
    _target: unknown,
    _meta: unknown,
    run: () => Promise<unknown>,
  ) => run(),
}));

import { GET as listUsers } from "@/app/api/admin/users/route";
import { GET as userDetail, PATCH as patchUser } from "@/app/api/admin/users/[id]/route";

const ADMIN = { id: "admin-1", email: "admin@simplyfit.app" };
const adminClient = { from: vi.fn() };
const USER = { id: "user-9", email: "member@example.com", access: { plan: "free", disabledAt: null } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ admin: adminClient, user: ADMIN });
  mocks.listHostedUsers.mockResolvedValue({ rows: [USER], total: 1 });
  mocks.hostedUserDetail.mockResolvedValue(USER);
  mocks.setHostedAccess.mockResolvedValue(null);
});

describe("GET /api/admin/users", () => {
  it("returns the hosted user directory", async () => {
    const res = await listUsers(new Request("https://app.example/api/admin/users?q=alex&offset=2"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ rows: [USER], total: 1 });
    expect(mocks.listHostedUsers).toHaveBeenCalledWith(adminClient, "alex", 2);
  });
});

describe("GET /api/admin/users/[id]", () => {
  it("returns 404 when the account is missing", async () => {
    mocks.hostedUserDetail.mockResolvedValue(null);
    const res = await userDetail(new Request("https://app.example/api/admin/users/missing"), { params: Promise.resolve({ id: "missing" }) });
    expect(res.status).toBe(404);
  });

  it("returns the account payload when found", async () => {
    const res = await userDetail(new Request("https://app.example/api/admin/users/user-9"), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(USER);
  });
});

describe("PATCH /api/admin/users/[id]", () => {
  function patchRequest(body: unknown, extra: Record<string, string> = {}) {
    return new Request("https://app.example/api/admin/users/user-9", {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: "https://app.example", cookie: "sb=1", ...extra },
      body: JSON.stringify(body),
    });
  }

  it("updates access and returns the refreshed user", async () => {
    const res = await patchUser(patchRequest({ disabled: true, plan: "granted" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(200);
    expect(mocks.setHostedAccess).toHaveBeenCalled();
    const patch = mocks.setHostedAccess.mock.calls[0][3] as { disabledAt: string | null; plan?: string };
    expect(patch.plan).toBe("granted");
    expect(patch.disabledAt).toMatch(/^\d{4}-/);
  });

  it("returns 400 for a missing JSON body", async () => {
    const res = await patchUser(
      new Request("https://app.example/api/admin/users/user-9", { method: "PATCH", headers: { origin: "https://app.example", cookie: "sb=1" } }),
      { params: Promise.resolve({ id: "user-9" }) },
    );
    expect(res.status).toBe(400);
    expect(mocks.setHostedAccess).not.toHaveBeenCalled();
  });

  it("forwards setHostedAccess failures as 400", async () => {
    mocks.setHostedAccess.mockRejectedValue(new Error("No account with that id."));
    const res = await patchUser(patchRequest({ plan: "granted" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "No account with that id." });
  });

  it("surfaces a billing warning on the response when setHostedAccess returns one", async () => {
    mocks.setHostedAccess.mockResolvedValue("Stripe subscription still active.");
    const res = await patchUser(patchRequest({ plan: "none" }), { params: Promise.resolve({ id: "user-9" }) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ warning: "Stripe subscription still active." });
  });
});