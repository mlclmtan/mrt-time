/**
 * A tiny in-memory stale-while-revalidate cache for slow upstream calls
 * (LTA DataMall, data.gov.sg). A request never waits on a refresh while a
 * usable old value exists; concurrent misses share one fetch; failures are
 * remembered for `failTtlMs` so a down upstream isn't hit on every request;
 * a cold miss waits at most `coldWaitMs` (the fetch carries on and fills the
 * cache for the next request). `wait: "full"` (crons) always waits for a
 * fresh value once the TTL has passed.
 */
import { after } from "next/server";

export type SwrOptions = {
  /** A value younger than this is served without refreshing. */
  ttlMs: number;
  /** After a failed fetch, wait this long before trying again. */
  failTtlMs: number;
  /** An old value is still served (while refreshing) up to this age. */
  staleMaxMs: number;
  /** Longest a request waits when there is nothing usable cached. */
  coldWaitMs: number;
  clock?: () => number;
};

type Entry<T> = { value: T | null; at: number; tried: number; failed: boolean };

/** Keep a background promise alive after the response (Vercel functions); no-op outside a request. */
export function keepAlive(promise: Promise<unknown>) {
  try {
    after(promise.then(() => undefined, () => undefined));
  } catch {
    /* Outside a request scope (tests, scripts): the promise still runs. */
  }
}

/**
 * A short TTL cache of promises (so concurrent callers share one load),
 * bounded to `maxEntries` (oldest dropped first). A rejected load is
 * forgotten at once.
 */
export function createTtlCache<T>(ttlMs: number, maxEntries: number, clock: () => number = Date.now) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const now = clock();
      const hit = entries.get(key);
      if (hit && now - hit.at < ttlMs) return hit.value;
      for (const [k, e] of entries) if (now - e.at >= ttlMs) entries.delete(k);
      const value = load();
      entries.set(key, { at: now, value });
      value.catch(() => {
        if (entries.get(key)?.value === value) entries.delete(key);
      });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
      return value;
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

export function createSwrCache<T>(opts: SwrOptions) {
  const clock = opts.clock ?? Date.now;
  const entries = new Map<string, Entry<T>>();
  const inflight = new Map<string, Promise<T | null>>();

  function refresh(key: string, load: () => Promise<T | null>): Promise<T | null> {
    const running = inflight.get(key);
    if (running) return running;
    const settle = (value: T | null) => {
      const now = clock();
      const prev = entries.get(key);
      entries.set(
        key,
        value != null ? { value, at: now, tried: now, failed: false } : { value: prev?.value ?? null, at: prev?.at ?? 0, tried: now, failed: true },
      );
      return value;
    };
    const p = load()
      .then(settle, () => settle(null))
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  function usable(e: Entry<T> | undefined, now: number): T | null {
    return e && e.value != null && now - e.at < opts.staleMaxMs ? e.value : null;
  }

  return {
    async get(key: string, load: () => Promise<T | null>, wait: "capped" | "full" = "capped"): Promise<T | null> {
      const now = clock();
      const e = entries.get(key);
      if (e && now - e.tried < (e.failed ? opts.failTtlMs : opts.ttlMs)) return usable(e, now);
      const old = usable(e, now);
      const p = refresh(key, load);
      // "full" (crons): wait for the fresh value, the old one only if the fetch fails.
      if (wait === "full") return (await p) ?? old;
      if (old != null) {
        keepAlive(p);
        return old;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const capped = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), opts.coldWaitMs);
      });
      const winner = await Promise.race([p, capped]).finally(() => clearTimeout(timer));
      if (winner == null) keepAlive(p);
      return winner;
    },
    clear() {
      entries.clear();
      inflight.clear();
    },
  };
}
