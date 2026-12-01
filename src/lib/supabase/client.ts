"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parse, serialize } from "cookie";
import { authCookieOptions, rememberIsPersistent } from "../session-cookie";
import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured } from "./config";

let client: SupabaseClient | null = null;

export function getSupabaseBrowser() {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      cookies: {
        getAll() {
          if (typeof document === "undefined") return [];
          const parsed = parse(document.cookie);
          return Object.keys(parsed).map((name) => ({ name, value: parsed[name] ?? "" }));
        },
        setAll(list) {
          if (typeof document === "undefined") return;
          const persistent = rememberIsPersistent(document.cookie);
          for (const { name, value, options } of list) {
            document.cookie = serialize(name, value, authCookieOptions(options, persistent) ?? {});
          }
        },
      },
    });
  }
  return client;
}
