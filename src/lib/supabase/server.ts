import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { authCookieOptions, REMEMBER_COOKIE } from "../session-cookie";
import { hasConfirmedAdultBody } from "../onboarding-body";
import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured } from "./config";

export async function getSupabaseServer() {
  if (!isSupabaseConfigured) return null;
  const store = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          const persistent = store.get(REMEMBER_COOKIE)?.value !== "0";
          list.forEach(({ name, value, options }) => store.set(name, value, authCookieOptions(options, persistent)));
        } catch {
          // Called from a Server Component; the proxy refreshes the session instead.
        }
      },
    },
  });
}

/** Service-role client. Bypasses RLS — only use after verifying the caller. */
export function getSupabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!isSupabaseConfigured || !key) return null;
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const EXPERIENCE_VALUES = ["new", "intermediate", "advanced"] as const;
const EQUIPMENT_VALUES = ["full_gym", "home_gym", "home_dumbbells", "bodyweight"] as const;

/** Returns the stored value only if it is one of the allowed options, otherwise null. */
function pick<T extends string>(value: unknown, options: readonly T[]): T | null {
  return options.find((option) => option === value) ?? null;
}

/** Profile fields the AI routes use. Cloud AI is part of the product, so there is no per-account switch. */
export async function loadOwnAiProfile(req: Request, userId: string) {
  const header = req.headers.get("authorization");
  const supabase =
    header?.startsWith("Bearer ")
      ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: { persistSession: false },
          global: { headers: { Authorization: header } },
        })
      : await getSupabaseServer();
  if (!supabase) return null;
  const { data, error } = await supabase.from("profiles").select("intake, onboarded_at").eq("id", userId).maybeSingle();
  if (error || !data) return null;
  const intake = (data.intake ?? {}) as {
    dietaryPreferences?: unknown;
    allergies?: unknown;
    age?: unknown;
    experience?: unknown;
    equipment?: unknown;
    liftingSessionMinutes?: unknown;
    liftingDaysPerWeek?: unknown;
  };
  const inRange = (value: unknown, lo: number, hi: number) => (typeof value === "number" && Number.isFinite(value) && value >= lo && value <= hi ? value : null);
  return {
    dietaryPreferences: Array.isArray(intake.dietaryPreferences) ? intake.dietaryPreferences.filter((item): item is string => typeof item === "string") : [],
    allergies: typeof intake.allergies === "string" ? intake.allergies : "",
    age: intake.age,
    confirmedAdult: hasConfirmedAdultBody(intake),
    onboardedAt: typeof data.onboarded_at === "string" ? data.onboarded_at : null,
    // Prefer the saved training facts to values bundled with an individual request.
    experience: pick(intake.experience, EXPERIENCE_VALUES),
    equipment: pick(intake.equipment, EQUIPMENT_VALUES),
    liftingSessionMinutes: inRange(intake.liftingSessionMinutes, 15, 180),
    liftingDaysPerWeek: inRange(intake.liftingDaysPerWeek, 0, 7),
  };
}

/**
 * Resolve the calling user from cookies or a Bearer token.
 * Returns `{ user: null, configured: false }` in local demo mode.
 */
export async function getRequestUser(req: Request) {
  if (!isSupabaseConfigured) return { configured: false as const, user: null, token: null };
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7);
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { data } = await anon.auth.getUser(token);
    return { configured: true as const, user: data.user ?? null, token };
  }
  const supabase = await getSupabaseServer();
  const { data } = await supabase!.auth.getUser();
  const { data: session } = await supabase!.auth.getSession();
  return { configured: true as const, user: data.user ?? null, token: session.session?.access_token ?? null };
}
