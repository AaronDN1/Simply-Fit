import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hostedAiEnabled, liveCheckoutEnabled } from "@/lib/launch";

describe("launch configuration", () => {
  beforeEach(() => {
    vi.stubEnv("ENABLE_HOSTED_AI", "true");
    vi.stubEnv("ENABLE_LIVE_BILLING", "true");
    vi.stubEnv("AI_PROVIDER_DAY_LIMIT", "50");
    vi.stubEnv("OPENAI_API_KEY", "test-fixture-ai-key");
    vi.stubEnv("AI_STATE_SECRET", "signing-secret-only-for-unit-tests");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "supabase-key-only-for-unit-tests");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://test.example");
    vi.stubEnv("LEGAL_OPERATOR_NAME", "Test Operator");
    vi.stubEnv("LEGAL_OPERATOR_LOCATION", "New York, US");
    vi.stubEnv("LEGAL_OPERATOR_ADDRESS", "Test mailing address");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("requires public operator details and explicit enablement", () => {
    expect(hostedAiEnabled()).toBe(true);
    expect(liveCheckoutEnabled()).toBe(true);
    vi.stubEnv("LEGAL_OPERATOR_NAME", "");
    expect(hostedAiEnabled()).toBe(false);
    expect(liveCheckoutEnabled()).toBe(false);
    vi.stubEnv("LEGAL_OPERATOR_NAME", "Test Operator");
    vi.stubEnv("ENABLE_HOSTED_AI", "false");
    expect(liveCheckoutEnabled()).toBe(false);
  });

  it("fails closed with a shared secret or a paused project budget", () => {
    vi.stubEnv("AI_STATE_SECRET", process.env.SUPABASE_SERVICE_ROLE_KEY);
    expect(hostedAiEnabled()).toBe(false);
    vi.stubEnv("AI_STATE_SECRET", "another-signing-secret-for-unit-tests");
    vi.stubEnv("AI_PROVIDER_DAY_LIMIT", "0");
    expect(hostedAiEnabled()).toBe(false);
  });

  it.each(["http://test.example", "https://test.example/checkout", "https://localhost:3000"])("refuses a live checkout return origin of %s", (origin) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", origin);
    expect(liveCheckoutEnabled()).toBe(false);
  });
});
