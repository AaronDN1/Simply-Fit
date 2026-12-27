import { beforeEach, describe, expect, it, vi } from "vitest";
import { REQUIRED_LEGAL } from "@/lib/legal";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  readAccepted: vi.fn(),
  record: vi.fn(),
  currentDocs: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getRequestUser: mocks.user,
  getSupabaseAdmin: mocks.admin,
}));

vi.mock("@/lib/billing-store", () => ({
  readAcceptedLegal: mocks.readAccepted,
  recordConsent: mocks.record,
  currentRequiredDocs: mocks.currentDocs,
}));

vi.mock("@/lib/safe-log", () => ({
  safeError: vi.fn(),
}));

import { POST } from "@/app/api/account/consent/route";

function consent(body: unknown, cookie?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin: "https://app.example",
    cookie: cookie ?? "session=1",
  };
  return new Request("https://app.example/api/account/consent", { method: "POST", headers, body: JSON.stringify(body) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue({});
  mocks.user.mockResolvedValue({
    configured: true,
    user: { id: "u1", user_metadata: {} },
  });
  mocks.readAccepted.mockResolvedValue({});
  mocks.currentDocs.mockReturnValue({ terms: REQUIRED_LEGAL.terms, privacy: REQUIRED_LEGAL.privacy });
  mocks.record.mockResolvedValue(undefined);
});

describe("POST /api/account/consent", () => {
  it("blocks cross-site writes", async () => {
    const res = await POST(
      new Request("https://app.example/api/account/consent", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example", cookie: "s=1" },
        body: JSON.stringify({ source: "gate", versions: REQUIRED_LEGAL }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 409 when gate acceptance names stale versions", async () => {
    const res = await POST(consent({ source: "gate", versions: { ...REQUIRED_LEGAL, terms: "stale" } }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ required: REQUIRED_LEGAL });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("records gate acceptance at the current versions", async () => {
    const res = await POST(consent({ source: "gate", versions: REQUIRED_LEGAL }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, accepted: true });
    expect(mocks.record).toHaveBeenCalledWith(mocks.admin(), "u1", mocks.currentDocs(), "gate");
  });

  it("accepts pending signup metadata without duplicating when already current", async () => {
    mocks.readAccepted.mockResolvedValue({ terms: REQUIRED_LEGAL.terms, privacy: REQUIRED_LEGAL.privacy });
    const res = await POST(consent({ source: "pending" }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, accepted: true });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("honors a pending cookie and clears it", async () => {
    const pending = { terms: REQUIRED_LEGAL.terms, privacy: REQUIRED_LEGAL.privacy, at: new Date().toISOString() };
    const encoded = encodeURIComponent(JSON.stringify(pending));
    const afterRecord = { terms: REQUIRED_LEGAL.terms, privacy: REQUIRED_LEGAL.privacy };
    mocks.readAccepted.mockResolvedValueOnce({}).mockResolvedValueOnce(afterRecord);
    const res = await POST(consent({ source: "pending" }, `session=1; sf_legal_pending=${encoded}`));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, accepted: true });
    expect(mocks.record).toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toContain("sf_legal_pending=");
  });
});