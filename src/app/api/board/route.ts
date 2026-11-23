import { stationBoard } from "@/lib/server/board";
import { json, publicJson, viewParams } from "@/lib/server/http";
import { timed } from "@/lib/server/metrics";
import { lineAlerts, crowdForStations } from "@/lib/server/lta";
import { getSession } from "@/lib/auth/server";
import { getStation } from "@/lib/network";

/**
 * GET /api/board?station=outram-park[&detail=1][&fresh=1] — every platform
 * direction + alerts + crowd. Without `detail=1` everyone (the owner too)
 * gets the visitors' view (times only, predict/privacy.ts) and the answer
 * is CDN-cacheable for 15 s. `detail=1` (sent by the owner's app) reads the
 * session: the owner gets how each train is known, fresh and never cached.
 */
export const GET = timed("/api/board", async (request) => {
  const url = new URL(request.url);
  const slug = url.searchParams.get("station") || "";
  const station = getStation(slug);
  if (!station) return json({ error: "Unknown station" }, 404);
  const { wantsDetail, fresh } = viewParams(url);
  const detail = wantsDetail && (await getSession())?.user.role === "owner";
  const [board, alerts, crowd] = await Promise.all([
    stationBoard(slug, Date.now(), { detail, fresh: detail || fresh }),
    lineAlerts().catch(() => null),
    crowdForStations(station.codes).catch(() => null),
  ]);
  const body = { board, alerts, crowd };
  return wantsDetail || fresh ? json(body) : publicJson(body);
});
