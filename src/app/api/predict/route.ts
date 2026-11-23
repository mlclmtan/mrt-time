import { platformPrediction } from "@/lib/server/board";
import { json, publicJson, viewParams } from "@/lib/server/http";
import { timed } from "@/lib/server/metrics";
import { getSession } from "@/lib/auth/server";
import { publicPrediction } from "@/lib/predict/privacy";

/**
 * GET /api/predict?station=EW17&direction=TO_EAST[&at=ISO][&detail=1] —
 * sources only with `detail=1` for the signed-in owner (never cached);
 * the public answer is CDN-cacheable for 15 s.
 */
export const GET = timed("/api/predict", async (request) => {
  const url = new URL(request.url);
  const station = url.searchParams.get("station") || "";
  const direction = url.searchParams.get("direction") || "";
  const atParam = url.searchParams.get("at");
  const at = atParam ? Date.parse(atParam) : Date.now();
  if (!Number.isFinite(at)) return json({ error: "Bad time" }, 400);
  const { wantsDetail, fresh } = viewParams(url);
  const detail = wantsDetail && (await getSession())?.user.role === "owner";
  const prediction = await platformPrediction(station, direction, at, { fresh: detail || fresh });
  if (!prediction) return json({ error: "Unknown station or direction" }, 404);
  const body = { station, direction, now: at, prediction: detail ? prediction : publicPrediction(prediction) };
  return wantsDetail || fresh ? json(body) : publicJson(body);
});
