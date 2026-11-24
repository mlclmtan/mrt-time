import { legacyDisruptionsUrl, schedulingAvailable } from "@/lib/push/config";
import { deleteSchedulesTo, qstashClient, verifyQStash } from "@/lib/push/qstash";
import { json } from "@/lib/server/http";

/**
 * Retired in v3.3: disruption checks are on demand only (GET /api/disruptions,
 * the "Check disruptions" button). This is no longer a scheduled entry point
 * and never sends a push or touches the database.
 *
 * A schedule made by an older `pnpm qstash:schedules` lives on in QStash after
 * a deploy, so a verified call from it deletes that schedule and answers 200
 * (a 4xx/5xx would only make QStash retry). Anything else gets 410 / 401.
 */
export async function POST(request: Request) {
  if (!schedulingAvailable()) return json({ error: "Gone: disruption checks are on demand." }, 410);
  const url = legacyDisruptionsUrl();
  const verified = await verifyQStash(request, url);
  if (!verified.ok) return verified.response;
  const removed = await deleteSchedulesTo(qstashClient(), url).catch(() => 0);
  return json({ retired: true, removed });
}
