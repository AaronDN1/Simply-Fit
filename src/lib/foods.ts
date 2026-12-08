/** Macros per 100 g: [kcal, protein, carbs, fat] */
type Macro = [number, number, number, number];

export interface FoodItem {
  id: string;
  name: string;
  aliases: string[];
  /** Cooked / ready-to-eat values. */
  per100: Macro;
  /** Raw / dry values for foods whose weight changes a lot when cooked. */
  raw?: Macro;
  /** Gram weights for household units. */
  units: Partial<Record<"unit" | "cup" | "tbsp" | "tsp" | "slice" | "scoop" | "serving", number>>;
  /** Default unit when the user gives a bare count ("2 eggs"). */
  countUnit?: "unit" | "slice" | "scoop" | "serving";
  /** Cooking fat / sauces meaningfully change the estimate. */
  prepMatters?: boolean;
  category: "protein" | "carb" | "fat" | "produce" | "dairy" | "condiment" | "drink" | "snack" | "meal";
}

export const FOODS: FoodItem[] = [
  { id: "chicken_breast", name: "Chicken breast", aliases: ["chicken breast", "chicken breasts", "grilled chicken", "chicken"], per100: [165, 31, 0, 3.6], raw: [120, 22.5, 0, 2.6], units: { unit: 170, serving: 120 }, prepMatters: true, category: "protein" },
  { id: "chicken_thigh", name: "Chicken thigh", aliases: ["chicken thigh", "chicken thighs"], per100: [209, 26, 0, 10.9], raw: [144, 19.7, 0, 6.6], units: { unit: 115 }, prepMatters: true, category: "protein" },
  { id: "ground_beef", name: "Ground beef 90/10", aliases: ["ground beef", "beef mince", "lean beef"], per100: [217, 26, 0, 11.7], raw: [176, 20, 0, 10], units: { serving: 113 }, category: "protein" },
  { id: "steak", name: "Sirloin steak", aliases: ["steak", "sirloin", "beef steak", "ribeye"], per100: [206, 30, 0, 9], raw: [160, 21, 0, 8], units: { unit: 225 }, prepMatters: true, category: "protein" },
  { id: "salmon", name: "Salmon", aliases: ["salmon", "salmon fillet"], per100: [206, 22, 0, 12.4], raw: [208, 20, 0, 13], units: { unit: 150 }, prepMatters: true, category: "protein" },
  { id: "tuna_can", name: "Canned tuna (in water)", aliases: ["tuna", "canned tuna"], per100: [116, 25.5, 0, 0.8], units: { unit: 142, serving: 85 }, countUnit: "unit", category: "protein" },
  { id: "shrimp", name: "Shrimp", aliases: ["shrimp", "prawns"], per100: [99, 24, 0.2, 0.3], raw: [85, 20, 0, 0.5], units: { serving: 85 }, prepMatters: true, category: "protein" },
  { id: "turkey_ground", name: "Ground turkey 93/7", aliases: ["ground turkey", "turkey mince", "turkey"], per100: [213, 27, 0, 11.6], raw: [150, 19, 0, 8], units: { serving: 113 }, category: "protein" },
  { id: "tofu", name: "Firm tofu", aliases: ["tofu"], per100: [144, 17.3, 2.8, 8.7], units: { serving: 126 }, prepMatters: true, category: "protein" },
  { id: "egg", name: "Egg", aliases: ["eggs", "egg", "fried egg", "scrambled eggs", "boiled egg"], per100: [143, 12.6, 0.7, 9.5], units: { unit: 50 }, countUnit: "unit", prepMatters: true, category: "protein" },
  { id: "egg_white", name: "Egg whites", aliases: ["egg whites", "egg white"], per100: [52, 10.9, 0.7, 0.2], units: { unit: 33, cup: 243 }, countUnit: "unit", category: "protein" },
  { id: "whey", name: "Whey protein", aliases: ["protein shake", "whey", "protein powder", "scoop of protein", "scoops of protein", "scoop protein"], per100: [400, 80, 10, 5], units: { scoop: 30 }, countUnit: "scoop", category: "protein" },
  { id: "greek_yogurt", name: "Greek yogurt (nonfat)", aliases: ["greek yogurt", "greek yoghurt", "yogurt", "yoghurt"], per100: [59, 10.3, 3.6, 0.4], units: { cup: 245, unit: 170 }, countUnit: "unit", category: "dairy" },
  { id: "cottage_cheese", name: "Cottage cheese (2%)", aliases: ["cottage cheese"], per100: [84, 11, 4.3, 2.3], units: { cup: 226 }, category: "dairy" },
  { id: "milk", name: "Milk (2%)", aliases: ["milk"], per100: [50, 3.3, 4.8, 2], units: { cup: 244 }, countUnit: "serving", category: "dairy" },
  { id: "cheese", name: "Cheddar cheese", aliases: ["cheese", "cheddar"], per100: [403, 23, 3.1, 33], units: { slice: 21, cup: 113 }, countUnit: "slice", category: "dairy" },
  { id: "white_rice", name: "White rice", aliases: ["white rice", "jasmine rice", "basmati rice", "rice"], per100: [130, 2.7, 28.2, 0.3], raw: [365, 7.1, 80, 0.7], units: { cup: 158 }, category: "carb" },
  { id: "brown_rice", name: "Brown rice", aliases: ["brown rice"], per100: [123, 2.7, 25.6, 1], raw: [370, 7.9, 77, 2.9], units: { cup: 195 }, category: "carb" },
  { id: "pasta", name: "Pasta", aliases: ["pasta", "spaghetti", "penne", "noodles"], per100: [158, 5.8, 30.9, 0.9], raw: [371, 13, 75, 1.5], units: { cup: 140 }, category: "carb" },
  { id: "oats", name: "Rolled oats", aliases: ["oats", "oatmeal", "rolled oats", "porridge"], per100: [71, 2.5, 12, 1.5], raw: [389, 16.9, 66, 6.9], units: { cup: 81 }, category: "carb" },
  { id: "potato", name: "Potato", aliases: ["potato", "potatoes", "baked potato"], per100: [93, 2.5, 21, 0.1], units: { unit: 170 }, countUnit: "unit", prepMatters: true, category: "carb" },
  { id: "sweet_potato", name: "Sweet potato", aliases: ["sweet potato", "sweet potatoes"], per100: [90, 2, 20.7, 0.2], units: { unit: 150 }, countUnit: "unit", prepMatters: true, category: "carb" },
  { id: "bread", name: "Whole wheat bread", aliases: ["toast", "bread", "slice of bread", "slices of bread"], per100: [247, 13, 41, 3.4], units: { slice: 32 }, countUnit: "slice", category: "carb" },
  { id: "bagel", name: "Bagel", aliases: ["bagel", "bagels"], per100: [257, 10, 50, 1.6], units: { unit: 105 }, countUnit: "unit", category: "carb" },
  { id: "tortilla", name: "Flour tortilla", aliases: ["tortilla", "tortillas", "wrap", "wraps"], per100: [306, 8, 51, 8], units: { unit: 45 }, countUnit: "unit", category: "carb" },
  { id: "cereal", name: "Breakfast cereal", aliases: ["cereal", "cheerios", "corn flakes"], per100: [375, 8, 80, 3], units: { cup: 30 }, countUnit: "serving", category: "carb" },
  { id: "granola", name: "Granola", aliases: ["granola"], per100: [471, 10, 64, 20], units: { cup: 122 }, category: "carb" },
  { id: "black_beans", name: "Black beans", aliases: ["black beans", "beans"], per100: [132, 8.9, 23.7, 0.5], units: { cup: 172 }, category: "carb" },
  { id: "banana", name: "Banana", aliases: ["banana", "bananas"], per100: [89, 1.1, 22.8, 0.3], units: { unit: 118 }, countUnit: "unit", category: "produce" },
  { id: "apple", name: "Apple", aliases: ["apple", "apples"], per100: [52, 0.3, 13.8, 0.2], units: { unit: 182 }, countUnit: "unit", category: "produce" },
  { id: "orange", name: "Orange", aliases: ["orange", "oranges"], per100: [47, 0.9, 11.8, 0.1], units: { unit: 131 }, countUnit: "unit", category: "produce" },
  { id: "berries", name: "Mixed berries", aliases: ["berries", "blueberries", "strawberries", "raspberries"], per100: [50, 0.8, 12, 0.3], units: { cup: 148 }, category: "produce" },
  { id: "broccoli", name: "Broccoli", aliases: ["broccoli"], per100: [35, 2.4, 7.2, 0.4], units: { cup: 156 }, prepMatters: true, category: "produce" },
  { id: "salad", name: "Mixed greens", aliases: ["salad", "mixed greens", "spinach", "lettuce", "greens"], per100: [20, 1.8, 3.5, 0.3], units: { cup: 40 }, category: "produce" },
  { id: "mixed_veg", name: "Mixed vegetables", aliases: ["vegetables", "veggies", "mixed veg", "mixed vegetables"], per100: [65, 2.9, 13, 0.5], units: { cup: 182 }, prepMatters: true, category: "produce" },
  { id: "avocado", name: "Avocado", aliases: ["avocado", "avocados"], per100: [160, 2, 8.5, 14.7], units: { unit: 150 }, countUnit: "unit", category: "fat" },
  { id: "olive_oil", name: "Olive oil", aliases: ["olive oil", "oil", "cooking oil", "vegetable oil", "avocado oil"], per100: [884, 0, 0, 100], units: { tbsp: 13.5, tsp: 4.5 }, category: "fat" },
  { id: "butter", name: "Butter", aliases: ["butter"], per100: [717, 0.9, 0.1, 81], units: { tbsp: 14, tsp: 4.7 }, category: "fat" },
  { id: "peanut_butter", name: "Peanut butter", aliases: ["peanut butter", "pb"], per100: [588, 25, 20, 50], units: { tbsp: 16, tsp: 5.3 }, category: "fat" },
  { id: "almonds", name: "Almonds", aliases: ["almonds", "nuts"], per100: [579, 21, 21.6, 49.9], units: { cup: 143, serving: 28 }, category: "fat" },
  { id: "hummus", name: "Hummus", aliases: ["hummus"], per100: [166, 7.9, 14.3, 9.6], units: { tbsp: 15 }, category: "condiment" },
  { id: "mayo", name: "Mayonnaise", aliases: ["mayo", "mayonnaise"], per100: [680, 1, 0.6, 75], units: { tbsp: 13.8, tsp: 4.6 }, category: "condiment" },
  { id: "ketchup", name: "Ketchup", aliases: ["ketchup"], per100: [101, 1, 27, 0.1], units: { tbsp: 17 }, category: "condiment" },
  { id: "bbq_sauce", name: "BBQ sauce", aliases: ["bbq sauce", "barbecue sauce"], per100: [172, 0.8, 41, 0.6], units: { tbsp: 17 }, category: "condiment" },
  { id: "soy_sauce", name: "Soy sauce", aliases: ["soy sauce"], per100: [53, 8, 4.9, 0.6], units: { tbsp: 16 }, category: "condiment" },
  { id: "ranch", name: "Ranch dressing", aliases: ["ranch", "dressing"], per100: [430, 1, 6, 44], units: { tbsp: 15 }, category: "condiment" },
  { id: "honey", name: "Honey", aliases: ["honey"], per100: [304, 0.3, 82, 0], units: { tbsp: 21, tsp: 7 }, category: "condiment" },
  { id: "pizza", name: "Pizza (slice)", aliases: ["pizza", "slice of pizza", "slices of pizza"], per100: [266, 11, 33, 10], units: { slice: 107 }, countUnit: "slice", category: "meal" },
  { id: "burrito", name: "Burrito", aliases: ["burrito"], per100: [190, 8.5, 22, 7.5], units: { unit: 400 }, countUnit: "unit", category: "meal" },
  { id: "protein_bar", name: "Protein bar", aliases: ["protein bar", "bar"], per100: [350, 33, 38, 11], units: { unit: 60 }, countUnit: "unit", category: "snack" },
  { id: "dark_chocolate", name: "Dark chocolate", aliases: ["chocolate", "dark chocolate"], per100: [546, 4.9, 61, 31], units: { serving: 28 }, category: "snack" },
  { id: "coffee_latte", name: "Latte", aliases: ["latte", "cappuccino"], per100: [56, 3.4, 5.5, 2.2], units: { unit: 360 }, countUnit: "unit", category: "drink" },
  { id: "orange_juice", name: "Orange juice", aliases: ["orange juice", "oj", "juice"], per100: [45, 0.7, 10.4, 0.2], units: { cup: 248 }, category: "drink" },
];

export function searchFoods(q: string, limit = 8) {
  const s = q.trim().toLowerCase();
  if (!s) return FOODS.slice(0, limit);
  return FOODS.filter((f) => f.name.toLowerCase().includes(s) || f.aliases.some((a) => a.includes(s))).slice(0, limit);
}

export function macrosFor(food: FoodItem, grams: number, state: "cooked" | "raw" = "cooked") {
  const m = state === "raw" && food.raw ? food.raw : food.per100;
  const k = grams / 100;
  return {
    calories: Math.round(m[0] * k),
    proteinG: Math.round(m[1] * k * 10) / 10,
    carbsG: Math.round(m[2] * k * 10) / 10,
    fatG: Math.round(m[3] * k * 10) / 10,
  };
}

export interface EstimateItem {
  name: string;
  quantity: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface EstimateResult {
  status: "needs_info" | "ready" | "unknown";
  reply: string;
  mealName?: string;
  items: EstimateItem[];
  meal: "breakfast" | "lunch" | "dinner" | "snack" | null;
}

export function mealForTime(d = new Date()): "breakfast" | "lunch" | "dinner" | "snack" {
  const h = d.getHours();
  if (h < 11) return "breakfast";
  if (h < 15) return "lunch";
  if (h < 17) return "snack";
  if (h < 21) return "dinner";
  return "snack";
}