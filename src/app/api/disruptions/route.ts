import { getSession } from "@/lib/auth/server";
import { toDisruptionJourney } from "@/lib/disruptions";
import { handleDisruptionCheck, signedInWithoutDb, type DisruptionDeps } from "@/lib/server/disruptions";
import { ownerJourneys } from "@/lib/server/journeys";
import { lineAlerts } from "@/lib/server/lta";

const deps: DisruptionDeps = {
  signedIn: signedInWithoutDb,
  alerts: () => lineAlerts(),
  session: getSession,
  journeys: async (userId) => (await ownerJourneys(userId)).map(toDisruptionJourney),
  now: () => Date.now(),
};

/**
 * GET /api/disruptions[?lines=EWL,TEL] — signed in. Called only when the
 * owner taps "Check disruptions" (no schedule, no polling). LTA first; the
 * database only when no `lines` were sent and the feed has an affected
 * segment (see lib/server/disruptions.ts). Deliberately not `timed()`.
 */
export const GET = (request: Request) => handleDisruptionCheck(request, deps);
