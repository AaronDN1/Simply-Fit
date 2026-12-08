import { describe, expect, it } from "vitest";
import { assertProductionConfigured } from "@/lib/supabase/config";

describe("production configuration guard", () => {
  it("refuses to run in production without Supabase settings", () => {
    expect(() => assertProductionConfigured({ NODE_ENV: "production" }, false)).toThrow(/must be set in production/);
  });

  it("allows production when Supabase is configured", () => {
    expect(() => assertProductionConfigured({ NODE_ENV: "production" }, true)).not.toThrow();
  });

  it("keeps demo mode available in development and tests", () => {
    expect(() => assertProductionConfigured({ NODE_ENV: "development" }, false)).not.toThrow();
    expect(() => assertProductionConfigured({ NODE_ENV: "test" }, false)).not.toThrow();
    expect(() => assertProductionConfigured({}, false)).not.toThrow();
  });
});
