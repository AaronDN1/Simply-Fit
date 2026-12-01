import type { FoodEntry, SavedMeal } from "./types";
import { uid } from "./utils";

export function entriesForSavedMeal(meal: SavedMeal, date: string, createdAt = new Date().toISOString()): FoodEntry[] {
  return meal.items.map((item) => ({
    ...item,
    id: uid(),
    date,
    meal: meal.meal,
    source: "manual",
    createdAt,
  }));
}

/** Rows for save_food_meal. The same ids make a retry update the meal instead of adding it again. */
export function foodMealRows(entries: FoodEntry[]) {
  return entries.map((entry) => ({
    id: entry.id,
    date: entry.date,
    meal: entry.meal,
    name: entry.name,
    quantity: entry.quantity,
    calories: Math.round(entry.calories),
    protein_g: entry.proteinG,
    carbs_g: entry.carbsG,
    fat_g: entry.fatG,
    source: entry.source,
    created_at: entry.createdAt,
  }));
}
