import type { ProfileField } from "../profile-save";
import type { CardioEntry, DailyLog, FoodEntry, Profile, Snapshot, WorkoutLog } from "../types";

/** Persistence boundary. The store keeps state in memory and writes through one of these. */
export interface DataAdapter {
  load(): Promise<Snapshot>;
  loadFoodDay?(date: string): Promise<FoodEntry[]>;
  /** Writes the changed columns. Returns the stored `updated_at`, or the previous one when nothing changed. */
  saveProfile(previous: Profile, next: Profile, fields: ProfileField[]): Promise<string | null>;
  upsertFood(entry: FoodEntry): Promise<void>;
  /** Inserts every item, or none of them. A retry with the same ids updates those rows. */
  saveFoods(entries: FoodEntry[]): Promise<void>;
  deleteFood(id: string): Promise<void>;
  upsertCardio(entry: CardioEntry): Promise<void>;
  deleteCardio(id: string): Promise<void>;
  upsertDaily(log: DailyLog, patch: Partial<Omit<DailyLog, "date">>): Promise<void>;
  upsertWorkout(log: WorkoutLog): Promise<void>;
  deleteWorkout(id: string): Promise<void>;
  /** Removes all tracked data but keeps the account. */
  clearAll(): Promise<void>;
}
