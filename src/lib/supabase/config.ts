export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/**
 * A production deployment must never run in local demo mode. Demo keeps accounts and data in the browser, so a
 * missing setting would silently lose data and skip sign-in. Fail at startup and say which settings are missing.
 */
export function assertProductionConfigured(env: { NODE_ENV?: string }, configured: boolean) {
  if (env.NODE_ENV === "production" && !configured) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set in production. The app will not start in local demo mode."
    );
  }
}

assertProductionConfigured(process.env, isSupabaseConfigured);
