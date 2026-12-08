/**
 * Where a day's weight came from. A health-app import never replaces a weight that is not from a health app.
 * A weight with no recorded source (saved before this was tracked) counts as manual, so it is protected too.
 */
export type WeightSource = "manual" | "apple_health" | "health_connect";

export type DeviceWeightSource = Exclude<WeightSource, "manual">;

export function isDeviceWeightSource(value: unknown): value is DeviceWeightSource {
  return value === "apple_health" || value === "health_connect";
}

/** True when an import may replace the weight already stored for the day. */
export function importMayReplaceWeight(existing: { weightKg: number | null | undefined; weightSource?: string | null }): boolean {
  if (existing.weightKg == null) return true;
  return isDeviceWeightSource(existing.weightSource);
}

/**
 * Turns a daily-log write into the fields to store. A weight write records its source. An import whose stored weight
 * is protected has its weight removed, so the stored weight and its source are kept.
 */
export function dailyWeightPatch<T extends object>(
  current: { weightKg: number | null; weightSource?: WeightSource | null },
  patch: T,
  source?: DeviceWeightSource
): T & { weightSource?: WeightSource | null } {
  if (!("weightKg" in patch)) return patch;
  const weighed = patch as T & { weightKg: number | null };
  if (source && !importMayReplaceWeight(current)) {
    const { weightKg: _kept, weightSource: _ignored, ...rest } = weighed as T & { weightKg: number | null; weightSource?: WeightSource | null };
    return rest as T;
  }
  return { ...patch, weightSource: weighed.weightKg == null ? null : (source ?? "manual") };
}
