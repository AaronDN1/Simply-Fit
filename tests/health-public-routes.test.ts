import { describe, expect, it } from "vitest";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as legalRequiredGet } from "@/app/api/legal/required/route";
import { POST as healthIngestPost } from "@/app/api/health/ingest/route";
import { REQUIRED_LEGAL } from "@/lib/legal";

describe("public health + legal probes", () => {
  it("GET /api/health returns ok with no-store cache", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("GET /api/legal/required returns server REQUIRED_LEGAL", async () => {
    const res = await legalRequiredGet();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(REQUIRED_LEGAL);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("POST /api/health/ingest is closed with 503", async () => {
    const res = await healthIngestPost();
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/unavailable/i);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});