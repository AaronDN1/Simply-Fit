function configuredOrigin(value: string | undefined) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function isLoopback(host: string) {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export function productionOrigin(value: string | undefined) {
  const url = configuredOrigin(value);
  return url?.protocol === "https:" && !isLoopback(url.hostname) ? url.origin : null;
}

/** Picks the origin for OAuth, password reset, and Stripe returns. A localhost site URL is ignored on a real host. */
export function preferredOrigin(requestOrigin: string, configured: string | undefined) {
  const fallback = requestOrigin.replace(/\/$/, "");
  const url = configuredOrigin(configured);
  if (!url) return fallback;
  if (isLoopback(url.hostname)) {
    return isLoopback(new URL(fallback).hostname) && ["http:", "https:"].includes(url.protocol) ? url.origin : fallback;
  }
  return url.protocol === "https:" ? url.origin : fallback;
}
