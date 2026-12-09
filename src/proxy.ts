import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCookieOptions, REMEMBER_COOKIE } from "./lib/session-cookie";

const PROTECTED = ["/today", "/nutrition", "/training", "/activity", "/progress", "/plan", "/settings", "/onboarding", "/admin"];
const AUTH_PAGES = ["/login", "/signup"];

function documentPolicy(nonce: string, supabaseUrl: string | undefined, https: boolean) {
  const connect = ["'self'"];
  if (supabaseUrl) {
    try {
      const origin = new URL(supabaseUrl).origin;
      connect.push(origin, origin.replace(/^http/, "ws"));
    } catch {
      // Bad deployment configuration must not widen the browser's network permissions.
    }
  }
  return [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'",
    "form-action 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'",
    "style-src 'self' 'unsafe-inline'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://*.posthog.com`,
    "worker-src 'self' blob: data:", `connect-src ${connect.join(" ")} https://*.posthog.com`,
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const nonce = process.env.NODE_ENV === "production" ? Buffer.from(crypto.randomUUID()).toString("base64") : null;
  const policy = nonce ? documentPolicy(nonce, url, request.nextUrl.protocol === "https:") : null;
  const passThrough = () => {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("x-nonce");
    requestHeaders.delete("content-security-policy");
    if (nonce && policy) {
      requestHeaders.set("x-nonce", nonce);
      requestHeaders.set("Content-Security-Policy", policy);
    }
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    if (policy) response.headers.set("Content-Security-Policy", policy);
    if (policy) response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
  // Local demo mode: auth is enforced client-side.
  if (!url || !key) return passThrough();

  let response = passThrough();
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        const persistent = request.cookies.get(REMEMBER_COOKIE)?.value !== "0";
        const cookies = list.map(({ name, value, options }) => ({ name, value, options: authCookieOptions(options, persistent) }));
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = passThrough();
        cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;

  if (!user && PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))) {
    const to = request.nextUrl.clone();
    to.pathname = "/login";
    to.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return redirectWithSession(to, response);
  }
  const stayOnSite = request.nextUrl.searchParams.get("site") === "1";
  if (user && (AUTH_PAGES.includes(path) || (path === "/" && !stayOnSite))) {
    const to = request.nextUrl.clone();
    to.pathname = "/today";
    to.search = "";
    return redirectWithSession(to, response);
  }
  return response;
}

/** A fresh redirect drops the session cookies Supabase just refreshed. Copy them over. */
function redirectWithSession(to: URL, session: NextResponse) {
  const redirect = NextResponse.redirect(to);
  redirect.headers.set("Cache-Control", "private, no-store");
  const setCookies = session.headers.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) redirect.headers.append("set-cookie", cookie);
    return redirect;
  }
  for (const cookie of session.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|xml|txt)$).*)"],
};
