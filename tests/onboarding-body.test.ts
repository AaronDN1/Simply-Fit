import { expect, it } from "vitest";
import { hasConfirmedAdultBody, onboardingBodyError } from "@/lib/onboarding-body";
import { hasRecentAuthentication } from "@/lib/aal";

const adult = { age: 30, heightCm: 175, weightKg: 80 };

it("requires actual measurements and accepts plan ages from 16 to 90", () => {
  expect(onboardingBodyError({})).not.toBeNull();
  expect(onboardingBodyError({ ...adult, age: 15 })).not.toBeNull();
  expect(onboardingBodyError({ ...adult, age: 16 })).toBeNull();
  expect(onboardingBodyError({ ...adult, age: 17 })).toBeNull();
  expect(onboardingBodyError({ ...adult, age: 90 })).toBeNull();
  expect(onboardingBodyError({ ...adult, age: 91 })).not.toBeNull();
  expect(onboardingBodyError({ ...adult, heightCm: "" })).not.toBeNull();
  expect(onboardingBodyError({ ...adult, weightKg: "" })).not.toBeNull();
});

it("requires confirmation and age 18 for adult eligibility", () => {
  expect(hasConfirmedAdultBody(adult)).toBe(false);
  expect(hasConfirmedAdultBody({ ...adult, age: 16, bodyConfirmed: true })).toBe(false);
  expect(hasConfirmedAdultBody({ ...adult, age: 17, bodyConfirmed: true })).toBe(false);
  expect(hasConfirmedAdultBody({ ...adult, age: 18, bodyConfirmed: true })).toBe(true);
});

it("checks when the user authenticated and does not treat token refresh as reauthentication", () => {
  const now = 1_800_000_000_000;
  const token = (amr: unknown) => `x.${Buffer.from(JSON.stringify({ iat: now / 1000, amr })).toString("base64url")}.x`;
  expect(hasRecentAuthentication(token([{ method: "password", timestamp: now / 1000 - 60 }]), now)).toBe(true);
  expect(hasRecentAuthentication(token([{ method: "oauth", timestamp: now / 1000 - 700 }]), now)).toBe(false);
  expect(hasRecentAuthentication(token([{ method: "token_refresh", timestamp: now / 1000 }]), now)).toBe(false);
});
