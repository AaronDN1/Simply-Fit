/** Only use these claims after the server has verified the access token. */
function verifiedClaims(token: string | null): { aal?: unknown; amr?: unknown } | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function aalFromAccessToken(token: string | null): "aal1" | "aal2" | null {
  const level = verifiedClaims(token)?.aal;
  return level === "aal1" || level === "aal2" ? level : null;
}

const REAUTH_METHODS = new Set(["password", "oauth", "otp", "totp", "magiclink", "recovery", "sso/saml", "email/signup"]);

export function hasRecentAuthentication(token: string | null, now = Date.now()) {
  const methods = verifiedClaims(token)?.amr;
  if (!Array.isArray(methods)) return false;
  return methods.some((item) => {
    if (!item || typeof item !== "object" || !REAUTH_METHODS.has(item.method) || !Number.isFinite(item.timestamp)) return false;
    const elapsed = now - item.timestamp * 1000;
    return elapsed >= -30_000 && elapsed <= 10 * 60_000;
  });
}
