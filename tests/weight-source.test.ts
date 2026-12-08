import { describe, expect, it } from "vitest";
import { dailyWeightPatch, importMayReplaceWeight } from "@/lib/weight-source";

describe("importMayReplaceWeight", () => {
  it("allows an import when no weight is stored", () => {
    expect(importMayReplaceWeight({ weightKg: null, weightSource: null })).toBe(true);
  });

  it("allows an import to replace a weight from a health app", () => {
    expect(importMayReplaceWeight({ weightKg: 80, weightSource: "apple_health" })).toBe(true);
    expect(importMayReplaceWeight({ weightKg: 80, weightSource: "health_connect" })).toBe(true);
  });

  it("refuses to replace a manual weight", () => {
    expect(importMayReplaceWeight({ weightKg: 80, weightSource: "manual" })).toBe(false);
  });

  it("refuses to replace a weight with no recorded source (saved before sources were tracked)", () => {
    expect(importMayReplaceWeight({ weightKg: 80, weightSource: null })).toBe(false);
    expect(importMayReplaceWeight({ weightKg: 80 })).toBe(false);
  });
});

describe("dailyWeightPatch", () => {
  it("leaves writes that do not touch weight alone", () => {
    const patch = { steps: 9000 };
    expect(dailyWeightPatch({ weightKg: 80, weightSource: "manual" }, patch)).toEqual({ steps: 9000 });
  });

  it("records manual when the user enters a weight", () => {
    expect(dailyWeightPatch({ weightKg: null }, { weightKg: 79.4 })).toEqual({ weightKg: 79.4, weightSource: "manual" });
  });

  it("records the device platform when an import writes an empty day", () => {
    expect(dailyWeightPatch({ weightKg: null }, { weightKg: 79.4 }, "apple_health")).toEqual({ weightKg: 79.4, weightSource: "apple_health" });
  });

  it("lets an import update a weight that came from a health app", () => {
    expect(dailyWeightPatch({ weightKg: 80, weightSource: "health_connect" }, { weightKg: 79.4 }, "apple_health")).toEqual({
      weightKg: 79.4,
      weightSource: "apple_health",
    });
  });

  it("drops an import's weight when it would replace a manual weight, and keeps the other fields", () => {
    const next = dailyWeightPatch({ weightKg: 80, weightSource: "manual" }, { weightKg: 70, steps: 4000 }, "apple_health");
    expect(next).toEqual({ steps: 4000 });
    expect(next).not.toHaveProperty("weightKg");
    expect(next).not.toHaveProperty("weightSource");
  });

  it("drops an import's weight when the stored weight has no source", () => {
    expect(dailyWeightPatch({ weightKg: 80, weightSource: null }, { weightKg: 70 }, "health_connect")).toEqual({});
  });

  it("lets a manual edit overwrite a device weight, and records it as manual", () => {
    expect(dailyWeightPatch({ weightKg: 80, weightSource: "apple_health" }, { weightKg: 78 })).toEqual({ weightKg: 78, weightSource: "manual" });
  });

  it("clears the source when the weight is cleared", () => {
    expect(dailyWeightPatch({ weightKg: 80, weightSource: "manual" }, { weightKg: null })).toEqual({ weightKg: null, weightSource: null });
  });
});
