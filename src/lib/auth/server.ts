import { headers } from "next/headers";
import { cache } from "react";
import { devBypassAllowed, roleFor, type Role } from "./access";
import { cookieSecret, sessionCookieValue, signedBy } from "./session-cookie";

export function authConfigured() {
  return Boolean(
    process.env.DATABASE_URL &&
      process.env.BETTER_AUTH_SECRET &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET,
  );
}
export type SessionUser = { id: string; email: string; name: string; role: Role };

const DEV_USER: SessionUser = { id: "dev-user", email: "dev@localhost", name: "Dev", role: "owner" };

/**
 * The signed-in owner/analyst, or null. Production never bypasses auth.
 * One lookup per server render (the layout and the page both ask); route
 * handlers call it once anyway (React `cache` is a pass-through there).
 */
export const getSession = cache(readSession);

async function readSession(): Promise<{ user: SessionUser } | null> {
  if (devBypassAllowed() && !authConfigured()) return { user: DEV_USER };
  if (!authConfigured()) return null;
  try {
    const reqHeaders = await headers();
    const token = sessionCookieValue(reqHeaders.get("cookie"));
    const secret = cookieSecret();
    if (!token || !secret || !(await signedBy(token, secret))) return null;
    // Better Auth checks expiry, token binding and the signed session-data cache.
    // A session-token signature alone cannot authorize owner data or writes.
    const { getAuth } = await import("./auth");
    const session = await getAuth().api.getSession({ headers: reqHeaders });
    const role = roleFor(session?.user.email);
    return session && role
      ? { user: { id: session.user.id, email: session.user.email, name: session.user.name, role } }
      : null;
  } catch {
    return null;
  }
}
