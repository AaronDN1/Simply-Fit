/** Session preference the proxy and the auth callback can see. Missing means keep the sign-in. */
export const REMEMBER_COOKIE = "simplyfit-remember";

/** Matches the default Supabase auth cookie lifetime. */
export const REMEMBER_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

interface AuthCookieOptions {
  maxAge?: number;
  expires?: Date | string;
  [key: string]: unknown;
}

function expired(expires: Date | string | undefined) {
  if (!expires) return false;
  const time = expires instanceof Date ? expires.getTime() : Date.parse(expires);
  return !Number.isNaN(time) && time <= Date.now();
}

/**
 * An unchecked Remember me makes the auth cookies session cookies.
 * A sign-out still has to delete them, so a past expiry or a non-positive max age stays.
 * A missing preference stays persistent so existing sessions are left signed in.
 */
export function authCookieOptions<T extends AuthCookieOptions>(options: T | undefined, persistent: boolean): T | undefined {
  if (persistent || !options) return options;
  const deleting = typeof options.maxAge === "number" && options.maxAge <= 0;
  if (deleting || expired(options.expires)) return options;
  const next = { ...options };
  delete next.maxAge;
  delete next.expires;
  return next;
}

export function rememberIsPersistent(cookieHeader: string | null | undefined) {
  if (!cookieHeader) return true;
  const match = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${REMEMBER_COOKIE}=`));
  if (!match) return true;
  return match.slice(REMEMBER_COOKIE.length + 1) !== "0";
}

/** Cookie assignment written before email or Google sign-in. Unchecked has no Max-Age, so it ends with the browser session. */
export function rememberCookieAssignment(remember: boolean, secure: boolean) {
  const maxAge = remember ? `; Max-Age=${REMEMBER_MAX_AGE_SECONDS}` : "";
  const secureFlag = secure ? "; Secure" : "";
  return `${REMEMBER_COOKIE}=${remember ? "1" : "0"}; Path=/; SameSite=Lax${maxAge}${secureFlag}`;
}

export function writeRememberPreference(remember: boolean) {
  if (typeof document === "undefined") return;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:";
  document.cookie = rememberCookieAssignment(remember, secure);
}
