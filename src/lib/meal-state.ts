/**
 * The meal being estimated, held as items with stable ids.
 *
 * The AI does not resend the whole meal. It returns operations (add, update, remove) that name existing ids, so
 * "actually it was three eggs" changes the eggs already in the meal instead of adding a second set. The server
 * applies the operations, rejects any result that breaks a deterministic check, and signs the state it returns
 * (see ai/signing.ts) so the browser cannot rewrite it.
 *
 * Pure functions only: no network, no storage, no randomness (ids are passed in).
 */

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export interface MealItem {
  id: string;
  name: string;
  quantity: string;
  /** Total grams when the estimate knows the weight, otherwise null. Used only for plausibility checks. */
  grams: number | null;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface MealOp {
  op: "add" | "update" | "remove";
  /** Required for update and remove. Must be an id from the current meal. */
  id: string | null;
  name: string;
  quantity: string;
  grams: number | null;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export const MEAL_LIMITS = {
  maxItems: 20,
  maxNameLength: 80,
  maxQuantityLength: 120,
  maxOps: 30,
  maxItemCalories: 3000,
  maxItemMacroGrams: 400,
  maxItemGrams: 5000,
  maxMealCalories: 6000,
  /** Fat is 9 kcal/g and the densest common foods (oil, butter) are about 7–9 kcal/g. */
  maxKcalPerGram: 9.5,
  /** Protein, carbs, and fat grams cannot meaningfully exceed the portion weight (small slack for rounding). */
  macroGramSlack: 1.05,
} as const;

/** Calories may differ from 4P + 4C + 9F by this much. Fiber, alcohol, and rounding account for the gap. */
const CALORIE_TOLERANCE = { minimum: 30, fraction: 0.2 } as const;

/** Lowercase letters only, with a trailing "s" dropped, so "eggs" and "Egg" match. */
export function normalizeFoodName(name: string) {
  return name.toLowerCase().replace(/[^a-z]/g, "").replace(/s$/, "");
}

export type ApplyResult = { ok: true; items: MealItem[] } | { ok: false; error: string };

/**
 * Applies the AI's operations to the current items. Any operation that cannot be applied rejects the whole set,
 * so a partial edit never lands. Operations are applied in order.
 */
export function applyOps(current: MealItem[], ops: MealOp[], newId: () => string): ApplyResult {
  let next = current.map((item) => ({ ...item }));
  for (const op of ops) {
    if (op.op === "remove") {
      if (!op.id || !next.some((item) => item.id === op.id)) {
        return { ok: false, error: `A remove names an item that is not in the meal${op.id ? ` (${op.id})` : ""}.` };
      }
      next = next.filter((item) => item.id !== op.id);
      continue;
    }

    const values = {
      name: op.name.trim(),
      quantity: op.quantity.trim(),
      grams: op.grams,
      calories: op.calories,
      proteinG: op.proteinG,
      carbsG: op.carbsG,
      fatG: op.fatG,
    };

    if (op.op === "update") {
      const index = op.id ? next.findIndex((item) => item.id === op.id) : -1;
      if (index < 0) {
        return { ok: false, error: `An update names an item that is not in the meal${op.id ? ` (${op.id})` : ""}.` };
      }
      next[index] = { id: next[index].id, ...values };
      continue;
    }

    // add
    const key = normalizeFoodName(values.name);
    const existing = key ? next.find((item) => normalizeFoodName(item.name) === key) : undefined;
    if (existing) {
      return {
        ok: false,
        error: `"${values.name}" is already in the meal as "${existing.name}" (id ${existing.id}). Use an update to change that item instead of adding it again.`,
      };
    }
    next.push({ id: newId(), ...values });
  }
  return { ok: true, items: next };
}

/** Deterministic checks on a whole meal. An empty list means the meal passes. */
export function validateMeal(items: MealItem[]): string[] {
  const issues: string[] = [];
  if (items.length > MEAL_LIMITS.maxItems) issues.push(`The meal has more than ${MEAL_LIMITS.maxItems} items.`);

  const seen = new Map<string, string>();
  let total = 0;
  for (const item of items) {
    issues.push(...itemIssues(item));
    if (Number.isFinite(item.calories)) total += item.calories;
    const key = normalizeFoodName(item.name);
    if (key) {
      const prior = seen.get(key);
      if (prior !== undefined) {
        issues.push(`"${item.name}" appears twice (as "${prior}"). Combine them into one item with the total quantity.`);
      } else {
        seen.set(key, item.name);
      }
    }
  }
  if (total > MEAL_LIMITS.maxMealCalories) {
    issues.push(`The meal totals ${Math.round(total)} kcal, which is more than a single meal can plausibly hold.`);
  }
  return issues;
}

function itemIssues(item: MealItem): string[] {
  const label = `"${item.name}"`;
  const issues: string[] = [];
  if (!item.name.trim() || item.name.length > MEAL_LIMITS.maxNameLength) {
    issues.push(`An item needs a name of 1 to ${MEAL_LIMITS.maxNameLength} characters.`);
  }
  if (item.quantity.length > MEAL_LIMITS.maxQuantityLength) {
    issues.push(`${label} has a quantity longer than ${MEAL_LIMITS.maxQuantityLength} characters.`);
  }

  const numbers = [item.calories, item.proteinG, item.carbsG, item.fatG];
  if (!numbers.every((n) => Number.isFinite(n))) return [...issues, `${label} has a value that is not a number.`];
  if (numbers.some((n) => n < 0)) return [...issues, `${label} has a negative value.`];
  if (item.calories > MEAL_LIMITS.maxItemCalories) issues.push(`${label} is ${Math.round(item.calories)} kcal, which is too much for one item.`);
  if (item.proteinG > MEAL_LIMITS.maxItemMacroGrams || item.carbsG > MEAL_LIMITS.maxItemMacroGrams || item.fatG > MEAL_LIMITS.maxItemMacroGrams) {
    issues.push(`${label} has more than ${MEAL_LIMITS.maxItemMacroGrams} g of one macronutrient.`);
  }

  const atwater = 4 * item.proteinG + 4 * item.carbsG + 9 * item.fatG;
  const tolerance = Math.max(CALORIE_TOLERANCE.minimum, CALORIE_TOLERANCE.fraction * Math.max(item.calories, atwater));
  if (Math.abs(item.calories - atwater) > tolerance) {
    issues.push(`${label}: ${Math.round(item.calories)} kcal does not match its macros (${Math.round(atwater)} kcal from protein, carbs, and fat).`);
  }

  if (item.grams !== null) {
    if (!Number.isFinite(item.grams) || item.grams <= 0 || item.grams > MEAL_LIMITS.maxItemGrams) {
      issues.push(`${label} has an implausible weight.`);
    } else {
      if (item.calories / item.grams > MEAL_LIMITS.maxKcalPerGram) {
        issues.push(`${label}: ${Math.round(item.calories)} kcal in ${Math.round(item.grams)} g is more energy than food holds.`);
      }
      const macroGrams = item.proteinG + item.carbsG + item.fatG;
      if (macroGrams > item.grams * MEAL_LIMITS.macroGramSlack + 2) {
        issues.push(`${label}: ${Math.round(macroGrams)} g of protein, carbs, and fat in a ${Math.round(item.grams)} g portion.`);
      }
    }
  }
  return issues;
}
