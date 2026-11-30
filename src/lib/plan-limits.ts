import type { AccountAccess } from "./types";

/** Counters the server enforces. Unlimited is a high fair-use ceiling, not an open meter. */
export interface PlanLimits {
  textPerDay: number;
  photosPerDay: number;
  voicePerDay: number;
  draftsPerMonth: number;
  savedMeals: number;
}

export const FAIR_USE: PlanLimits = {
  textPerDay: 100,
  photosPerDay: 40,
  voicePerDay: 40,
  draftsPerMonth: 60,
  savedMeals: 2000,
};

const FREE: PlanLimits = {
  textPerDay: 3,
  photosPerDay: 0,
  voicePerDay: 0,
  draftsPerMonth: 2,
  savedMeals: 10,
};

const PAID: PlanLimits = {
  textPerDay: 25,
  photosPerDay: 8,
  voicePerDay: 8,
  draftsPerMonth: 15,
  savedMeals: 200,
};

export function limitsFor(plan: AccountAccess["plan"] | null | undefined): PlanLimits {
  if (plan === "unlimited" || plan === "granted") return FAIR_USE;
  if (plan === "paid") return PAID;
  return FREE;
}

export function usagePeriod(kind: "day" | "month" | "minute", now = new Date()) {
  const iso = now.toISOString();
  if (kind === "month") return iso.slice(0, 7);
  if (kind === "minute") return iso.slice(0, 16);
  return iso.slice(0, 10);
}

/** A Stripe customer may be attached only when it has no owner, or this user is already the owner. */
export function stripeCustomerAttachable(owner: string | null | undefined, userId: string) {
  return !owner || owner === userId;
}

export function savedMealCapMessage(plan: AccountAccess["plan"] | null | undefined, count: number) {
  const cap = limitsFor(plan).savedMeals;
  if (count < cap) return null;
  return `This plan saves up to ${cap} meals.`;
}
