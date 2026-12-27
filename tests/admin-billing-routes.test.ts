import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listStripeWebhookIssues: vi.fn(),
  reconcileHostedBilling: vi.fn(),
}));

vi.mock("@/lib/admin-server", () => ({
  requireAdmin: mocks.requireAdmin,
  listStripeWebhookIssues: mocks.listStripeWebhookIssues,
  reconcileHostedBilling: mocks.reconcileHostedBilling,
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

import { GET as webhooksGet } from "@/app/api/admin/billing/webhooks/route";
import { GET as reconcileGet } from "@/app/api/admin/billing/reconcile/route";

const ADMIN = { id: "admin-1", email: "admin@simplyfit.app" };
const adminClient = { from: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ admin: adminClient, user: ADMIN });
  mocks.listStripeWebhookIssues.mockResolvedValue([{ id: "evt_1", type: "checkout.session.completed" }]);
  mocks.reconcileHostedBilling.mockResolvedValue({ checked: 1, mismatches: [] });
});

describe("GET /api/admin/billing/webhooks", () => {
  it("returns webhook issue rows for an admin", async () => {
    const res = await webhooksGet(new Request("https://app.example/api/admin/billing/webhooks?limit=10"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ rows: [{ id: "evt_1", type: "checkout.session.completed" }] });
    expect(mocks.listStripeWebhookIssues).toHaveBeenCalledWith(adminClient, 10);
  });

  it("forwards the admin gate refusal", async () => {
    const { NextResponse } = await import("next/server");
    mocks.requireAdmin.mockResolvedValue({ error: NextResponse.json({ error: "Not allowed." }, { status: 403 }) });
    const res = await webhooksGet(new Request("https://app.example/api/admin/billing/webhooks"));
    expect(res.status).toBe(403);
    expect(mocks.listStripeWebhookIssues).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/billing/reconcile", () => {
  it("returns a reconcile report for an admin", async () => {
    const res = await reconcileGet(new Request("https://app.example/api/admin/billing/reconcile?offset=5"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ checked: 1, mismatches: [] });
    expect(mocks.reconcileHostedBilling).toHaveBeenCalledWith(adminClient, 5);
  });

  it("maps reconcile failures to HTTP 500", async () => {
    mocks.reconcileHostedBilling.mockRejectedValue(new Error("Stripe isn't configured."));
    const res = await reconcileGet(new Request("https://app.example/api/admin/billing/reconcile"));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Stripe isn't configured." });
  });
});