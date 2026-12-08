import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redact, safeError } from "@/lib/safe-log";
vi.mock("next/server", () => ({ after: (callback: () => Promise<void>) => void callback() }));

describe("redact", () => {
  it("strips secrets and long quoted strings", () => {
    const out = redact(`failed sk_live_abc1234567890 "${"a".repeat(90)}"`);
    expect(out).not.toContain("sk_live_");
    expect(out).toContain("[omitted]");
  });
});

describe("safeError", () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true });

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.ERROR_ALERT_WEBHOOK;
    delete process.env.ERROR_ALERT_EMAIL;
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  });

  it("emails ERROR_ALERT_EMAIL via Resend when configured", async () => {
    process.env.ERROR_ALERT_EMAIL = "ops@example.com";
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "Simply Fit <alerts@example.com>";
    safeError("stripe webhook", new Error("customer missing"));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining("ops@example.com"),
      }),
    );
  });

  it("posts a short redacted line when ERROR_ALERT_WEBHOOK is https", async () => {
    process.env.ERROR_ALERT_WEBHOOK = "https://hooks.example/alert";
    safeError("stripe webhook", new Error("customer missing"));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.example/alert",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ scope: "stripe webhook", line: "Error" }),
      }),
    );
  });

  it("does not call the hook for non-https URLs", async () => {
    process.env.ERROR_ALERT_WEBHOOK = "http://insecure.example/hook";
    safeError("test", new Error("x"));
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
