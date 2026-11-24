/**
 * GET /api/disruptions — the on-demand "Check disruptions" answer (v3.3).
 *
 * Order matters (the old 5-minute schedule kept Neon awake ~20 h a day):
 *  1. A signed session cookie, checked without the database (401 otherwise).
 *  2. The LTA feed, always first (cached ~90 s in lta.ts).
 *  3. The database only when the client sent no cached journey lines AND
 *     the feed has an affected segment, i.e. the answer depends on the
 *     owner's journeys. Everything else (all clear, feed unavailable, or
 *     `?lines=` from the page) is answered without touching Neon.
 *
 * Not wrapped in `timed()`: that writes an api_metric row to the database.
 */
import { LINE_CODE_LIST } from "../network/data";
import { checkDisruptions, linesOf, type DisruptionJourney } from "../disruptions";
import { devBypassAllowed } from "../auth/access";
import { hasSignedSessionCookie } from "../auth/session-cookie";
import type { SessionUser } from "../auth/server";
import type { LineAlerts } from "./lta";
import { json } from "./http";

export type DisruptionDeps = {
  /** Cheap sign-in check, no database. */
  signedIn: (request: Request) => Promise<boolean>;
  alerts: () => Promise<LineAlerts | null>;
  /** Full session (may read the database). */
  session: () => Promise<{ user: SessionUser } | null>;
  /** The owner's saved journeys (reads the database). */
  journeys: (userId: string) => Promise<DisruptionJourney[]>;
  now: () => number;
};

const KNOWN_LINES: readonly string[] = LINE_CODE_LIST;

/** `?lines=EWL,TEL` → known line codes, once each; absent or empty → null (nothing cached). */
export function parseLines(value: string | null): string[] | null {
  if (!value?.trim()) return null;
  return [...new Set(value.split(",").map((l) => l.trim().toUpperCase()))].filter((l) => KNOWN_LINES.includes(l));
}

export async function handleDisruptionCheck(request: Request, deps: DisruptionDeps): Promise<Response> {
  if (!(await deps.signedIn(request))) return json({ error: "Please sign in." }, 401);
  const cached = parseLines(new URL(request.url).searchParams.get("lines"));
  const alerts = await deps.alerts().catch(() => null);
  if (cached || !alerts || !alerts.segments.length) return json(checkDisruptions(alerts, cached, deps.now()));

  // Something is affected and the page had no journeys to send: read them.
  const session = await deps.session();
  if (!session) return json({ error: "Please sign in again." }, 401);
  // Only the owner has saved journeys; anyone else gets every line.
  if (session.user.role !== "owner") return json(checkDisruptions(alerts, null, deps.now()));
  const journeys = await deps.journeys(session.user.id).catch(() => null);
  if (!journeys) return json(checkDisruptions(alerts, null, deps.now()));
  return json({ ...checkDisruptions(alerts, linesOf(journeys), deps.now()), journeys });
}

/** Signed session cookie, or the local `MRT_DEV_BYPASS=1 pnpm dev` user (never on a deployment). */
export async function signedInWithoutDb(request: Request): Promise<boolean> {
  return devBypassAllowed() || hasSignedSessionCookie(request);
}
