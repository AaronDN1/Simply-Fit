import { ADULT_AGE, MAX_AGE, MIN_AGE } from "./legal";

type BodyInput = { age?: unknown; heightCm?: unknown; weightKg?: unknown; bodyConfirmed?: unknown };

export function onboardingBodyError(body: BodyInput) {
  if (typeof body.age !== "number" || !Number.isInteger(body.age) || body.age < MIN_AGE || body.age > MAX_AGE) {
    return `Enter your age. New plans are available for ages ${MIN_AGE} to ${MAX_AGE}.`;
  }
  if (typeof body.heightCm !== "number" || !Number.isFinite(body.heightCm) || body.heightCm < 120 || body.heightCm > 230) {
    return "Enter a height between 120 and 230 cm (about 47.25 to 90.5 inches).";
  }
  if (typeof body.weightKg !== "number" || !Number.isFinite(body.weightKg) || body.weightKg < 35 || body.weightKg > 300) {
    return "Enter a weight between 35 and 300 kg (about 77.2 to 661.4 lb).";
  }
  return null;
}

export function confirmedBodyAge(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const body: BodyInput = value;
  if (body.bodyConfirmed !== true || typeof body.age !== "number" || onboardingBodyError(body)) return null;
  return body.age;
}

export function hasConfirmedAdultBody(value: unknown) {
  const age = confirmedBodyAge(value);
  return age !== null && age >= ADULT_AGE;
}
