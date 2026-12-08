import { describe, expect, it } from "vitest";
import { applyOps, MEAL_LIMITS, normalizeFoodName, validateMeal, type MealItem, type MealOp } from "@/lib/meal-state";

const eggs: MealItem = { id: "e1", name: "Eggs", quantity: "2 large", grams: 100, calories: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5 };
const toast: MealItem = { id: "t1", name: "Whole wheat toast", quantity: "1 slice", grams: 32, calories: 79, proteinG: 4.2, carbsG: 13.1, fatG: 1.1 };

function op(patch: Partial<MealOp> & Pick<MealOp, "op">): MealOp {
  return { id: null, name: "", quantity: "", grams: null, calories: 0, proteinG: 0, carbsG: 0, fatG: 0, ...patch };
}

const threeEggs = op({ op: "update", id: "e1", name: "Eggs", quantity: "3 large", grams: 150, calories: 214, proteinG: 18.9, carbsG: 1.1, fatG: 14.3 });
let n = 0;
const newId = () => `new${++n}`;

describe("applyOps: corrections change the existing item", () => {
  it("'actually it was three eggs' replaces two eggs and does not add three more", () => {
    const result = applyOps([eggs], [threeEggs], newId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ id: "e1", quantity: "3 large", calories: 214 });
  });

  it("keeps the id of an updated item and leaves other items alone", () => {
    const result = applyOps([eggs, toast], [threeEggs], newId);
    if (!result.ok) throw new Error(result.error);
    expect(result.items.map((i) => i.id)).toEqual(["e1", "t1"]);
    expect(result.items[1]).toEqual(toast);
  });

  it("refuses to add a food that is already in the meal, so a correction cannot double-count", () => {
    const result = applyOps([eggs], [op({ op: "add", name: "eggs", quantity: "1 large", calories: 72, proteinG: 6.3, carbsG: 0.4, fatG: 4.8 })], newId);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/already in the meal/);
    expect(result.error).toMatch(/update/);
  });

  it("adds a new food with a fresh id", () => {
    const result = applyOps([eggs], [op({ op: "add", name: "Banana", quantity: "1 medium", calories: 105, proteinG: 1.3, carbsG: 27, fatG: 0.4 })], newId);
    if (!result.ok) throw new Error(result.error);
    expect(result.items).toHaveLength(2);
    expect(result.items[1].id).toMatch(/^new\d+$/);
    expect(result.items[1].id).not.toBe(eggs.id);
  });

  it("removes an item by id", () => {
    const result = applyOps([eggs, toast], [op({ op: "remove", id: "t1" })], newId);
    if (!result.ok) throw new Error(result.error);
    expect(result.items.map((i) => i.id)).toEqual(["e1"]);
  });

  it("rejects an update, remove, or missing id that is not in the meal, and applies nothing", () => {
    for (const bad of [op({ op: "update", id: "ghost", name: "Eggs", quantity: "1" }), op({ op: "remove", id: "ghost" }), op({ op: "update", id: null, name: "Eggs" })]) {
      const result = applyOps([eggs], [threeEggs, bad], newId);
      expect(result.ok).toBe(false);
    }
  });

  it("is order-sensitive: a later op sees the earlier one's result", () => {
    const result = applyOps([eggs], [op({ op: "remove", id: "e1" }), threeEggs], newId);
    expect(result.ok).toBe(false);
  });

  it("does not mutate the input items", () => {
    const before = JSON.stringify([eggs]);
    applyOps([eggs], [threeEggs], newId);
    expect(JSON.stringify([eggs])).toBe(before);
  });
});

describe("normalizeFoodName", () => {
  it("matches singular and plural and ignores case and punctuation", () => {
    expect(normalizeFoodName("Eggs")).toBe(normalizeFoodName("egg"));
    expect(normalizeFoodName("Greek yogurt!")).toBe("greekyogurt");
  });
});

describe("validateMeal: deterministic checks", () => {
  it("passes a consistent, plausible item", () => {
    expect(validateMeal([eggs, toast])).toEqual([]);
  });

  it("flags negative and non-finite values", () => {
    expect(validateMeal([{ ...eggs, fatG: -1 }]).join(" ")).toMatch(/negative/);
    expect(validateMeal([{ ...eggs, calories: Number.NaN }]).join(" ")).toMatch(/not a number/);
    expect(validateMeal([{ ...eggs, proteinG: Number.POSITIVE_INFINITY }]).join(" ")).toMatch(/not a number/);
  });

  it("flags calories that disagree with the macros, beyond the tolerance", () => {
    const issues = validateMeal([{ ...eggs, calories: 900 }]);
    expect(issues.join(" ")).toMatch(/does not match its macros/);
  });

  it("allows a legitimate gap from fiber or rounding", () => {
    // 200 kcal vs 165 from macros: a 35 kcal gap is inside max(30, 20%).
    expect(validateMeal([{ ...eggs, calories: 200, proteinG: 10, carbsG: 20, fatG: 5, grams: null }])).toEqual([]);
  });

  it("flags more energy per gram than food holds", () => {
    const issues = validateMeal([{ ...eggs, calories: 900, proteinG: 0, carbsG: 0, fatG: 100, grams: 50 }]);
    expect(issues.join(" ")).toMatch(/more energy than food holds/);
  });

  it("flags macro grams that exceed the portion weight", () => {
    const issues = validateMeal([{ ...eggs, calories: 180, proteinG: 40, carbsG: 0, fatG: 0, grams: 20 }]);
    expect(issues.join(" ")).toMatch(/in a 20 g portion/);
  });

  it("flags an implausible weight", () => {
    expect(validateMeal([{ ...eggs, grams: 0 }]).join(" ")).toMatch(/implausible weight/);
    expect(validateMeal([{ ...eggs, grams: MEAL_LIMITS.maxItemGrams + 1 }]).join(" ")).toMatch(/implausible weight/);
  });

  it("flags the same food listed twice", () => {
    const issues = validateMeal([eggs, { ...eggs, id: "e2", name: "egg" }]);
    expect(issues.join(" ")).toMatch(/appears twice/);
  });

  it("flags too many items and an implausible meal total", () => {
    const many = Array.from({ length: MEAL_LIMITS.maxItems + 1 }, (_, i) => ({ ...toast, id: `t${i}`, name: `Food ${i}x${i}` }));
    expect(validateMeal(many).join(" ")).toMatch(/more than 20 items/);
    // Each item is individually plausible (2,500 kcal, macros consistent, under the macro caps); together they exceed one meal.
    const huge = ["Pasta", "Cake", "Rice"].map((name, i) => ({ ...eggs, id: `h${i}`, name, calories: 2500, proteinG: 0, carbsG: 400, fatG: 100, grams: null }));
    expect(validateMeal(huge).join(" ")).toMatch(/more than a single meal/);
  });

  it("flags a name or quantity that is too long", () => {
    expect(validateMeal([{ ...eggs, name: "x".repeat(MEAL_LIMITS.maxNameLength + 1) }]).join(" ")).toMatch(/name of 1 to 80/);
    expect(validateMeal([{ ...eggs, quantity: "x".repeat(MEAL_LIMITS.maxQuantityLength + 1) }]).join(" ")).toMatch(/quantity longer/);
  });
});
