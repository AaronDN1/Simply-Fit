/** Origin used only to detect when a path escapes the site. The path itself is what gets returned. */
const PARSE_ORIGIN = "https://app.local";

/**
 * Keeps a post-login or post-checkout return path on this site.
 * A leading slash is not enough: `/\host` is parsed as `//host`.
 */
export function safeInternalPath(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f]/.test(trimmed)) return fallback;
  if (/%5c|%2f%2f|%2f%5c/i.test(trimmed)) return fallback;
  let url: URL;
  try {
    url = new URL(trimmed, PARSE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PARSE_ORIGIN) return fallback;
  if (url.username || url.password) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (!path.startsWith("/") || path.startsWith("//")) return fallback;
  return path;
}
