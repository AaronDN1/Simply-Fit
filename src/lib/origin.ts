/**
 * Cross-site request check for state-changing routes that authenticate with cookies.
 *
 * A browser attaches cookies to a cross-site POST automatically, so a malicious page could submit one on a signed-in
 * user's behalf. Browsers send an Origin header on these requests, so the route can refuse any write whose Origin is
 * not this site. Requests that carry no cookies (token-authenticated, or unauthenticated) are not affected by this.
 */

function siteOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function allowedOrigins(req: Request) {
  const allowed = new Set([new URL(req.url).origin]);
  const configured = siteOrigin();
  if (configured) allowed.add(configured);
  return allowed;
}

/**
 * Cookie sessions on sensitive reads (account export) must not run from another site.
 * Bearer-authenticated calls are unchanged. When `Sec-Fetch-Site` is absent (tests, curl), only an explicit
 * cross-origin `Origin` or `Referer` blocks the request.
 */
export function isCrossSiteCookieSession(req: Request): boolean {
  if (req.headers.get("authorization")?.startsWith("Bearer ")) return false;
  if (!req.headers.get("cookie")) return false;

  const fetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite === "cross-site") return true;
  if (fetchSite === "same-origin" || fetchSite === "same-site") return false;

  const origin = req.headers.get("origin");
  if (origin) return !allowedOrigins(req).has(origin);

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      return !allowedOrigins(req).has(new URL(referer).origin);
    } catch {
      return true;
    }
  }
  return false;
}

/** True when the request is a write, carries cookies, and its Origin is missing or not this site. */
export function isCrossSiteWrite(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) return false;
  if (!req.headers.get("cookie")) return false;

  const origin = req.headers.get("origin");
  if (!origin) return true;
  return !allowedOrigins(req).has(origin);
}
