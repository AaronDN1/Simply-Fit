import { describe, expect, it } from "vitest";
import { mapConsent } from "@/lib/authority";
import { legalStatus, readPendingLegal, type RequiredLegal } from "@/lib/legal";

const required: RequiredLegal = { terms: "t2", privacy: "p2", ai_health_data: null };
const NOW = Date.parse("2026-12-04T12:00:00Z");

describe("legalStatus", () => {
  it("is loading, never needed, until the server has answered", () => {
    expect(legalStatus(null, {})).toEqual({ state: "loading" });
  });

  it("is accepted when every required document is current", () => {
    expect(legalStatus(required, { terms: "t2", privacy: "p2" })).toEqual({ state: "accepted" });
  });

  it("asks only for the documents that changed", () => {
    expect(legalStatus(required, { terms: "t1", privacy: "p2" })).toEqual({ state: "needed", missing: ["terms"] });
    expect(legalStatus(required, { terms: "t2", privacy: "p1" })).toEqual({ state: "needed", missing: ["privacy"] });
  });

  it("does not require a document whose version is null", () => {
    expect(legalStatus(required, { terms: "t2", privacy: "p2" }).state).toBe("accepted");
    const withAi: RequiredLegal = { ...required, ai_health_data: "a1" };
    expect(legalStatus(withAi, { terms: "t2", privacy: "p2" })).toEqual({ state: "needed", missing: ["ai_health_data"] });
  });

  it("treats a missing history as not accepted", () => {
    expect(legalStatus(required, undefined)).toEqual({ state: "needed", missing: ["terms", "privacy"] });
  });
});

describe("readPendingLegal", () => {
  const ok = { terms: "t2", privacy: "p2", at: new Date(NOW - 60_000).toISOString() };

  it("accepts a current, recent acceptance", () => {
    expect(readPendingLegal(ok, required, NOW)).toEqual({ docs: ["terms", "privacy"], at: ok.at });
  });

  it("rejects the wrong versions", () => {
    expect(readPendingLegal({ ...ok, terms: "t1" }, required, NOW)).toBeNull();
    expect(readPendingLegal({ ...ok, privacy: "p1" }, required, NOW)).toBeNull();
  });

  it("rejects a future date and one older than a week", () => {
    expect(readPendingLegal({ ...ok, at: new Date(NOW + 3_600_000).toISOString() }, required, NOW)).toBeNull();
    expect(readPendingLegal({ ...ok, at: new Date(NOW - 8 * 86_400_000).toISOString() }, required, NOW)).toBeNull();
  });

  it("rejects malformed values", () => {
    for (const bad of [null, undefined, "x", 5, {}, { terms: "t2" }, { ...ok, at: "not a date" }]) {
      expect(readPendingLegal(bad, required, NOW)).toBeNull();
    }
  });
});

describe("mapConsent", () => {
  it("keeps the newest version of each document", () => {
    const consent = mapConsent(
      { accepted_at: "2026-11-01T00:00:00Z", version: "t1" },
      [
        { document: "terms", version: "t1", accepted_at: "2026-11-01T00:00:00Z" },
        { document: "terms", version: "t2", accepted_at: "2026-12-01T00:00:00Z" },
        { document: "privacy", version: "p1", accepted_at: "2026-11-01T00:00:00Z" },
        { document: "nonsense", version: "x", accepted_at: "2026-12-02T00:00:00Z" },
      ]
    );
    expect(consent?.documents).toEqual({ terms: "t2", privacy: "p1" });
  });

  it("works from history alone and returns null when there is nothing", () => {
    expect(mapConsent(null, [{ document: "terms", version: "t2", accepted_at: "2026-12-01T00:00:00Z" }])?.documents).toEqual({ terms: "t2" });
    expect(mapConsent(null, [])).toBeNull();
    expect(mapConsent(null, null)).toBeNull();
  });
});
