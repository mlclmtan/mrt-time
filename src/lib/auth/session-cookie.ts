/**
 * Database-free sign-in check for answers built only from public data.
 *
 * Better Auth's session cookie holds `<token>.<signature>` (URI-encoded),
 * the signature being base64 HMAC-SHA256 of the token with
 * BETTER_AUTH_SECRET (better-call's signed-cookie format). A valid
 * signature proves this server issued the token at sign-in; it does NOT
 * prove the session is still live (signed out elsewhere, expired in the
 * database). Only `getSession()` can tell that, and it may read Neon, so
 * use this only where the answer is public anyway (LTA alerts) and the
 * point is to keep anonymous callers out without waking the database.
 */
export const SESSION_COOKIE_NAMES = ["__Secure-better-auth.session_token", "better-auth.session_token"] as const;

/** The raw (URI-decoded) session cookie value, or null. */
export function sessionCookieValue(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  const found = new Map<string, string>();
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    if (found.has(name)) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      /* Keep the raw value; its signature check fails. */
    }
    found.set(name, value);
  }
  for (const name of SESSION_COOKIE_NAMES) {
    const value = found.get(name);
    if (value) return value;
  }
  return null;
}

/** True when `value` is `<token>.<base64 HMAC-SHA256(secret, token)>`. */
export async function signedBy(value: string, secret: string): Promise<boolean> {
  const dot = value.lastIndexOf(".");
  if (dot < 1 || !secret) return false;
  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (signature.length !== 44 || !signature.endsWith("=")) return false;
  try {
    const bytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(token));
  } catch {
    return false;
  }
}

/**
 * The secret Better Auth signs cookies with: the first (current) entry of
 * BETTER_AUTH_SECRETS ("<version>:<secret>,…") when set, else BETTER_AUTH_SECRET.
 */
export function cookieSecret(env: Record<string, string | undefined> = process.env): string | undefined {
  const first = env.BETTER_AUTH_SECRETS?.split(",")[0]?.trim();
  const colon = first?.indexOf(":") ?? -1;
  if (first && colon > 0) return first.slice(colon + 1).trim() || undefined;
  return env.BETTER_AUTH_SECRET || undefined;
}

/** The request carries a session cookie this server signed (no database read). */
export async function hasSignedSessionCookie(request: Request, secret: string | undefined = cookieSecret()): Promise<boolean> {
  const value = sessionCookieValue(request.headers.get("cookie"));
  return Boolean(value && secret && (await signedBy(value, secret)));
}
