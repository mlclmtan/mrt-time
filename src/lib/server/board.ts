/** Live board for a station / one platform direction (shared by API + pages). */
import { directionsAt, getLine, getPlatform, getStation, inService, LINES, type LineCode, type RideOverrides } from "../network";
import { platformTrains, predict, type Observation, type Prediction, type TrainSighting } from "../predict";
import { sgtDate } from "../time";
import { getWindowSettings, loadObservations, type WindowSettings } from "./observations";
import { loadSightings } from "./sightings";
import { learnedRides } from "./rides";
import { lineAlerts, pausedLines } from "./lta";
import { publicPrediction, publicSeenTrains, type SeenTrain } from "../predict/privacy";

export type { SeenTrain };

export type BoardDirection = {
  key: string;
  label: { en: string; "zh-Hant": string };
  /** Destination as the platform board shows it ("Pasir Ris"). */
  board: { en: string; "zh-Hant": string };
  terminal: string;
  prediction: Prediction;
  /** Trains seen at this platform today, newest first. */
  seenToday: SeenTrain[];
};
export type BoardPlatform = {
  code: string;
  line: LineCode;
  lineName: { en: string; "zh-Hant": string };
  color: string;
  inService: boolean;
  directions: BoardDirection[];
};
export type Board = { station: string; now: number; platforms: BoardPlatform[] };

export const SEEN_TODAY_MAX = 12;

/** Trains known at a platform today that have already come (not future propagated ones). */
export function seenToday(
  input: { station: string; line: string; direction: string; observations: Observation[]; sightings: TrainSighting[]; propagate?: boolean; rides?: RideOverrides | null },
  now: number,
): SeenTrain[] {
  const today = sgtDate(now);
  return platformTrains(input)
    .filter((t) => sgtDate(t.at) === today && t.at <= now && t.seenAt <= now)
    .sort((a, b) => b.at - a.at)
    .slice(0, SEEN_TODAY_MAX)
    .map((t) => ({
      at: t.at,
      how: t.hops > 0 ? ("passed" as const) : t.kind === "board_reading" ? ("reading" as const) : ("boarded" as const),
      ...(t.hops > 0 ? { from: t.origin } : {}),
      spreadMin: t.spreadMin,
    }));
}

export type PredictionData = {
  observations: Observation[];
  sightings: TrainSighting[];
  settings: WindowSettings;
  /** Lines with an active LTA disruption alert: sightings stay at their own platform there. */
  pausedLines: string[];
  /** Ride minutes learned from the owner's trips. */
  rides: RideOverrides;
};
type Data = PredictionData;

/**
 * Every input in parallel. Readings and sightings are shared for 15 s
 * between requests around now (prediction-cache.ts) unless `fresh`; the
 * returned object is the caller's own, but its arrays are shared.
 */
async function loadFor(codes: string[], lines: string[], now: number, fresh = false): Promise<Data> {
  const [observations, sightings, settings, rides, alerts] = await Promise.all([
    loadObservations(codes, lines, now, { fresh }),
    loadSightings(lines, now, { fresh }),
    getWindowSettings(now),
    learnedRides(lines, now),
    lineAlerts().catch(() => null),
  ]);
  return { observations, sightings, settings, rides, pausedLines: pausedLines(alerts) };
}

/** Every per-platform prediction input that comes from the loaded data. */
export function predictOptions(data: Data, line: string) {
  return {
    observations: data.observations,
    sightings: data.sightings,
    unstableWindows: data.settings.windows,
    windowsCustom: data.settings.custom,
    engine: data.settings.engine,
    propagate: !data.pausedLines.includes(line),
    rides: data.rides,
  };
}

function predictWith(data: Data, line: string, direction: string, station: string, now: number) {
  return predict({ line, direction, station, now, ...predictOptions(data, line) });
}

/**
 * `detail`: how each train is known (signed-in owner only). Visitors get
 * times only — every train "seen", no source — see predict/privacy.ts.
 * `fresh` (default: with `detail`) skips the 15 s shared read cache, so
 * the owner's own taps show at once.
 */
export async function stationBoard(slug: string, now = Date.now(), opts: { detail?: boolean; fresh?: boolean } = {}): Promise<Board | null> {
  const station = getStation(slug);
  if (!station) return null;
  const lines = [...new Set(station.codes.map((c) => getPlatform(c)!.line))];
  const data = await loadFor(station.codes, lines, now, opts.fresh ?? Boolean(opts.detail));
  const shown = (p: Prediction) => (opts.detail ? p : publicPrediction(p));
  const seen = (s: SeenTrain[]) => (opts.detail ? s : publicSeenTrains(s));
  return {
    station: slug,
    now,
    platforms: station.codes.map((code) => {
      const line = LINES[getPlatform(code)!.line];
      return {
        code,
        line: line.code,
        lineName: line.name,
        color: line.color,
        inService: inService(line, now),
        // A terminal platform only has trains leaving one way.
        directions: directionsAt(code).map((d) => ({
          key: d.key,
          label: d.label,
          board: d.board,
          terminal: d.terminal,
          prediction: shown(predictWith(data, line.code, d.key, code, now)),
          seenToday: seen(seenToday({ station: code, line: line.code, direction: d.key, ...predictOptions(data, line.code) }, now)),
        })),
      };
    }),
  };
}

/**
 * Prediction for one platform direction. `excludeTripEventId` leaves out a
 * boarding being scored; `fresh` skips the shared 15 s read cache.
 */
export async function platformPrediction(code: string, direction: string, now = Date.now(), opts: { excludeTripEventId?: number; fresh?: boolean } = {}) {
  const platform = getPlatform(code);
  if (!platform || !getLine(platform.line)?.directions[direction]) return null;
  const data = await loadFor([code], [platform.line], now, opts.fresh);
  if (opts.excludeTripEventId != null) data.sightings = data.sightings.filter((s) => s.tripEventId !== opts.excludeTripEventId);
  // Only what had been recorded by this moment.
  data.sightings = data.sightings.filter((s) => s.at < now && (s.recordedAt ?? s.at) <= now);
  data.observations = data.observations.filter((o) => o.capturedAt <= now);
  return predictWith(data, platform.line, direction, code, now);
}

/** Readings + sightings + windows for planning several legs at once (`fresh`: skip the shared read cache). */
export async function predictionData(codes: string[], lines: string[], now: number, opts: { fresh?: boolean } = {}): Promise<Data> {
  return loadFor(codes, lines, now, opts.fresh);
}
