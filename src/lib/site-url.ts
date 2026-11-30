/** Picks the origin for OAuth, password reset, and Stripe returns. A localhost site URL is ignored on a real host. */
export function preferredOrigin(requestOrigin: string, configured: string | undefined) {
  const fallback = requestOrigin.replace(/\/$/, "");
  const value = configured?.trim().replace(/\/$/, "");
  if (!value) return fallback;
  try {
    const host = new URL(value).hostname;
    const local = host === "localhost" || host === "127.0.0.1";
    const requestLocal = fallback.includes("localhost") || fallback.includes("127.0.0.1");
    if (local && !requestLocal) return fallback;
  } catch {
    return fallback;
  }
  return value;
}
