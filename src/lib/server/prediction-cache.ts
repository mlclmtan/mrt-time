/**
 * Prediction inputs (readings, sightings) shared between requests on one
 * server instance for 15 s, so a busy station's board, the planner and
 * /api/predict don't each re-read up to 10k rows. Only reads "around now"
 * use it (planner future times, scoring snapshots and back-dated readings
 * always read fresh), and the owner's own views pass `fresh` so a tap or
 * reading shows at once. Every write on this instance clears it; other
 * instances catch up within the TTL.
 *
 * Cached arrays are shared: callers must never sort or splice them in place.
 */
import { createTtlCache } from "./swr-cache";

export const PREDICTION_CACHE_MS = 15_000;
/** Reads for an instant further than this from the wall clock skip the cache. */
const NEAR_NOW_MS = 60_000;

const cache = createTtlCache<unknown>(PREDICTION_CACHE_MS, 48);

export function clearPredictionCache() {
  cache.clear();
}

export function predictionCacheSize() {
  return cache.size;
}

/** `load(now)` gets the wall clock when the result is cached (the inputs then serve any request in the next 15 s). */
export function cachedRead<T>(key: string, now: number, fresh: boolean | undefined, load: (at: number) => Promise<T>): Promise<T> {
  const wall = Date.now();
  if (fresh || Math.abs(now - wall) > NEAR_NOW_MS) return load(now);
  return cache.get(key, () => load(wall)) as Promise<T>;
}

/** A stable cache key for a set of codes/lines. */
export const setKey = (values: string[]) => [...new Set(values)].sort().join(",");
