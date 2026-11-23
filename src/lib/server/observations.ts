/**
 * Observation queries. Request paths never read whole tables: every read
 * is keyed by platform/station codes or line+direction, bounded in time.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, dbConfigured, type Db } from "../db";
import { appSetting, observation } from "../db/schema";
import { DEFAULT_UNSTABLE_WINDOWS, type Observation, type UnstableWindow } from "../predict";
import { DAY } from "../time";
import { canonicalDirection } from "../network";
import { cachedRead, setKey } from "./prediction-cache";

export const HISTORY_DAYS = 120;

/** Only the columns prediction uses (never device / IP / provenance). */
export const observationColumns = {
  id: observation.id,
  station: observation.station,
  line: observation.line,
  direction: observation.direction,
  destination: observation.destination,
  capturedAt: observation.capturedAt,
  minutes: observation.minutes,
  source: observation.source,
  status: observation.status,
};
type Row = Pick<typeof observation.$inferSelect, keyof typeof observationColumns>;
export function toObservation(r: Row): Observation {
  return {
    id: r.id,
    station: r.station,
    line: r.line,
    // Pre-v2.2 Circle Line keys are read as the current direction.
    direction: canonicalDirection(r.line, r.direction, r.station),
    destination: r.destination,
    capturedAt: new Date(r.capturedAt).getTime(),
    minutes: r.minutes,
    source: r.source as Observation["source"],
    status: r.status as Observation["status"],
  };
}

export function observationStore(db: Pick<Db, "select">) {
  return {
    /** Approved readings at the given platforms (codes), recent history. */
    async forPlatforms(codes: string[], now: number): Promise<Observation[]> {
      if (!codes.length) return [];
      const rows = await db
        .select(observationColumns)
        .from(observation)
        .where(
          and(
            inArray(observation.station, codes),
            eq(observation.status, "approved"),
            gte(observation.capturedAt, new Date(now - HISTORY_DAYS * DAY)),
          ),
        )
        .orderBy(desc(observation.capturedAt))
        .limit(2000);
      return rows.map(toObservation);
    },
    /** Approved readings on lines (for band headways), recent history. */
    async forLines(lines: string[], now: number): Promise<Observation[]> {
      if (!lines.length) return [];
      const rows = await db
        .select(observationColumns)
        .from(observation)
        .where(
          and(
            inArray(observation.line, lines),
            eq(observation.status, "approved"),
            gte(observation.capturedAt, new Date(now - HISTORY_DAYS * DAY)),
          ),
        )
        .orderBy(desc(observation.capturedAt))
        .limit(3000);
      return rows.map(toObservation);
    },
    /** Approved readings at one platform within ±window of an instant (moderation). */
    async near(station: string, line: string, direction: string, at: number, windowMs: number): Promise<Observation[]> {
      const rows = await db
        .select(observationColumns)
        .from(observation)
        .where(
          and(
            eq(observation.station, station),
            eq(observation.line, line),
            eq(observation.direction, direction),
            eq(observation.status, "approved"),
            gte(observation.capturedAt, new Date(at - windowMs)),
            sql`${observation.capturedAt} <= ${new Date(at + windowMs).toISOString()}::timestamptz`,
          ),
        )
        .limit(50);
      return rows.map(toObservation);
    },
  };
}

/**
 * Readings for prediction at the given platforms, merged with line-wide
 * history. Shared for 15 s around now unless `fresh` (prediction-cache.ts).
 */
export async function loadObservations(codes: string[], lines: string[], now: number, opts: { fresh?: boolean } = {}): Promise<Observation[]> {
  if (!dbConfigured()) return [];
  const store = observationStore(getDb());
  const [platform, line] = await Promise.all([
    cachedRead(`obs:p:${setKey(codes)}`, now, opts.fresh, (at) => store.forPlatforms(codes, at)),
    cachedRead(`obs:l:${setKey(lines)}`, now, opts.fresh, (at) => store.forLines(lines, at)),
  ]);
  const seen = new Set<number>();
  return [...platform, ...line].filter((o) => (o.id == null || seen.has(o.id) ? false : (seen.add(o.id), true)));
}

export type PredictorEngine = "v1" | "v2";
export type WindowSettings = {
  windows: UnstableWindow[];
  /** Edited in admin (then they win over learning). */
  custom: boolean;
  /** Admin kill switch: "v1" = the v1.2 predictor everywhere (app_setting predictor_engine). */
  engine: PredictorEngine;
};
export const ENGINE_SETTING_KEY = "predictor_engine";
let windowsCache: { at: number; value: WindowSettings } | null = null;
/** Unstable windows (the admin's list when saved, else the default) and the predictor engine. */
export async function getWindowSettings(now = Date.now()): Promise<WindowSettings> {
  const fallback: WindowSettings = { windows: DEFAULT_UNSTABLE_WINDOWS, custom: false, engine: "v2" };
  if (!dbConfigured()) return fallback;
  if (windowsCache && now - windowsCache.at < 60_000) return windowsCache.value;
  try {
    const rows = await getDb()
      .select()
      .from(appSetting)
      .where(inArray(appSetting.key, ["unstable_windows", ENGINE_SETTING_KEY]));
    const windows = rows.find((r) => r.key === "unstable_windows")?.value;
    const engine = (rows.find((r) => r.key === ENGINE_SETTING_KEY)?.value as { engine?: string } | undefined)?.engine;
    const value: WindowSettings = {
      ...(Array.isArray(windows) ? { windows: windows as UnstableWindow[], custom: true } : { windows: DEFAULT_UNSTABLE_WINDOWS, custom: false }),
      engine: engine === "v1" ? "v1" : "v2",
    };
    windowsCache = { at: now, value };
    return value;
  } catch {
    return fallback;
  }
}
export async function getUnstableWindows(now = Date.now()): Promise<UnstableWindow[]> {
  return (await getWindowSettings(now)).windows;
}
export function clearWindowsCache() {
  windowsCache = null;
}
