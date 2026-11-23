/** Owner journeys (from the DB seed) and the planner shared by API + pages. */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, dbConfigured } from "../db";
import { journey, place } from "../db/schema";
import { DIRECTION_KEY_RE, LINE_CODE_LIST, PLATFORM_CODE_RE, findRoutes, getPlatform, getStation, stationForCode } from "../network";
import { planForward, planLeaveBy, planList, routeToLegs, type Leg, type Plan, type TrainSource } from "../journey/plan";
import { isRainy, predictionSource } from "../journey/source";
import { commuteView, type CommuteProgress, type CommuteView } from "../journey/commute";
import { predictionData, predictOptions, type PredictionData } from "./board";
import { predict } from "../predict";
import type { Prediction } from "../predict/types";
import { publicReason } from "../predict/privacy";
import { forecastFor, twoHourForecast } from "./weather";
import { affectedLines, lineAlerts } from "./lta";
import { createTtlCache } from "./swr-cache";

const code = z.string().regex(PLATFORM_CODE_RE);
export const legSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("walk"), min: z.number().min(0).max(120), label: z.string().max(60).optional(), tip: z.string().max(200).optional() }),
  z.object({
    kind: z.literal("ride"),
    line: z.enum(LINE_CODE_LIST),
    from: code,
    to: code,
    direction: z.string().regex(DIRECTION_KEY_RE),
    rideMin: z.number().min(0).max(120).optional(),
    tip: z.string().max(200).optional(),
  }),
  z.object({ kind: z.literal("transfer"), min: z.number().min(0).max(60), at: z.string().max(40).optional(), tip: z.string().max(200).optional() }),
]);
export const legsSchema = z.array(legSchema).min(1).max(12);

export type OwnerJourney = {
  id: number;
  key: string;
  name: string;
  fromPlace: string | null;
  toPlace: string | null;
  legs: Leg[];
  sheltered: boolean;
};

/**
 * Saved journeys change rarely (Me → edit), but /api/commute reads them on
 * every 30 s poll before it can load predictions: kept 60 s per user on this
 * instance, cleared when a journey is saved here.
 */
const JOURNEYS_TTL_MS = 60_000;
const journeysCache = createTtlCache<OwnerJourney[]>(JOURNEYS_TTL_MS, 16);
export function clearJourneysCache() {
  journeysCache.clear();
}

export async function ownerJourneys(userId: string): Promise<OwnerJourney[]> {
  if (!dbConfigured()) return [];
  return journeysCache.get(userId, () => readOwnerJourneys(userId));
}

async function readOwnerJourneys(userId: string): Promise<OwnerJourney[]> {
  const rows = await getDb()
    .select()
    .from(journey)
    .where(and(eq(journey.userId, userId), eq(journey.active, true)))
    .orderBy(asc(journey.sort), asc(journey.id));
  return rows.flatMap((r) => {
    const legs = legsSchema.safeParse(r.legs);
    return legs.success
      ? [{ id: r.id, key: r.key, name: r.name, fromPlace: r.fromPlace, toPlace: r.toPlace, legs: legs.data as Leg[], sheltered: r.sheltered }]
      : [];
  });
}

export async function ownerPlaces(userId: string) {
  if (!dbConfigured()) return [];
  return getDb().select().from(place).where(eq(place.userId, userId));
}

export async function updateJourneyLegs(userId: string, key: string, legs: Leg[]) {
  await getDb()
    .update(journey)
    .set({ legs, updatedAt: new Date() })
    .where(and(eq(journey.userId, userId), eq(journey.key, key)));
  clearJourneysCache();
}

export type PlanMode = "depart" | "leave_by" | "list";
export type PlanResponse = {
  legs: Leg[];
  plans: Plan[];
  rain: { area: string; forecast: string; rainy: boolean } | null;
  alertLines: string[];
};

/** Planner trains from the loaded data (engine, disruption pause and learned rides included). */
function sourceFor(data: PredictionData) {
  return predictionSource(data.observations, data.settings.windows, {
    sightings: data.sightings,
    windowsCustom: data.settings.custom,
    engine: data.settings.engine,
    pausedLines: data.pausedLines,
    rides: data.rides,
  });
}

function ridesOf(legs: Leg[]) {
  return legs.filter((l): l is Extract<Leg, { kind: "ride" }> => l.kind === "ride");
}

/** `detail`: the owner sees how trains are known; the public planner gets "seen" reasons only (predict/privacy.ts). */
export async function planJourney(legs: Leg[], mode: PlanMode, at: number, opts: { detail?: boolean; fresh?: boolean } = {}): Promise<PlanResponse> {
  const rides = ridesOf(legs);
  const codes = [...new Set(rides.map((r) => r.from))];
  const lines = [...new Set(rides.map((r) => r.line))];
  const [data, forecast, alerts] = await Promise.all([
    // The owner's plans read fresh (own taps at once); public plans share the 15 s read cache.
    predictionData(codes, lines, at, { fresh: Boolean(opts.detail || opts.fresh) }),
    twoHourForecast(),
    lineAlerts().catch(() => null),
  ]);
  const full = sourceFor(data);
  const source: TrainSource = opts.detail
    ? full
    : (leg, around) => {
        const s = full(leg, around);
        return s.reason ? { ...s, reason: publicReason(s.reason) } : s;
      };
  const plans =
    mode === "list" ? planList(legs, at, source, 6) : mode === "leave_by" ? [planLeaveBy(legs, at, source)] : [planForward(legs, at, source)];
  const firstStation = rides[0] ? stationForCode(rides[0].from) : undefined;
  const hit = firstStation && forecast ? forecastFor(firstStation, forecast) : null;
  const area = hit?.area;
  const text = hit?.forecast;
  const affected = affectedLines(alerts);
  return {
    legs,
    plans,
    rain: area && text ? { area, forecast: text, rainy: isRainy(text) } : null,
    alertLines: lines.filter((l) => affected.includes(l)),
  };
}

/**
 * Every prediction input a journey needs (fresh: the owner's own taps show
 * at once). Depends only on the legs, so /trip starts it in parallel with
 * reading today's taps. Null when the database fails.
 */
export function journeyPredictionData(journey: OwnerJourney, now: number): Promise<PredictionData | null> {
  const rides = ridesOf(journey.legs);
  return predictionData([...new Set(rides.map((r) => r.from))], [...new Set(rides.map((r) => r.line))], now, { fresh: true }).catch(() => null);
}

/**
 * Owner Home: next departures + "leave now" for the remaining legs of a
 * journey. Reads observations fresh every call, so a reading saved a
 * moment ago becomes the same-day anchor immediately.
 */
export async function commuteFor(
  journey: OwnerJourney,
  progress: CommuteProgress,
  now: number,
  opts: { data?: Promise<PredictionData | null> } = {},
): Promise<CommuteView> {
  // Predictions for all rides in the journey so transfer platforms are known (maybe already loading).
  const allRides = ridesOf(journey.legs);
  const data = await (opts.data ?? journeyPredictionData(journey, now));
  const source = data ? sourceFor(data) : predictionSource([], undefined);
  const view = commuteView(journey.key, journey.legs, progress, source, now);
  if (data) {
    const predictions: Record<string, Prediction> = {};
    for (const r of allRides) {
      predictions[`${r.from}|${r.direction}`] = predict({
        line: r.line,
        direction: r.direction,
        station: r.from,
        now,
        ...predictOptions(data, r.line),
      });
    }
    return { ...view, predictions };
  }
  return view;
}

/** Legs for a public route between two stations (≤ 2 transfers). */
export function publicLegs(fromSlug: string, toSlug: string, walkFrom = 0, walkTo = 0): Leg[] | null {
  if (!getStation(fromSlug) || !getStation(toSlug)) return null;
  const route = findRoutes(fromSlug, toSlug, 2)[0];
  return route ? routeToLegs(route, walkFrom, walkTo) : null;
}

export function transfersIn(legs: Leg[]) {
  return Math.max(0, ridesOf(legs).length - 1);
}
export { getPlatform };
