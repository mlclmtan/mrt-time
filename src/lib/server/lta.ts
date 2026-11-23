/**
 * LTA DataMall (free, LTA_ACCOUNT_KEY): Train Service Alerts and Station
 * Crowd Density Real Time. Cached ~90 s; returns null when the key is unset
 * or rejected so the UI simply hides alerts/crowd chips.
 */
import { createSwrCache } from "./swr-cache";

const BASE = "https://datamall2.mytransport.sg/ltaodataservice";
const TTL_MS = 90_000;

export type AlertSegment = { line: string; direction: string; stations: string[] };
export type LineAlerts = {
  status: 1 | 2;
  segments: AlertSegment[];
  messages: { content: string; createdDate: string }[];
};
export type CrowdLevel = "l" | "m" | "h" | "NA";

type Raw = Record<string, unknown>;

/** Parse the TrainServiceAlerts response (`value` is an object, not an array). */
export function parseAlerts(body: unknown): LineAlerts | null {
  const value = (body as { value?: Raw })?.value;
  if (!value || typeof value !== "object") return null;
  const status = Number(value.Status) === 2 ? 2 : 1;
  const segments = (Array.isArray(value.AffectedSegments) ? value.AffectedSegments : [])
    .map((s: Raw) => ({
      line: String(s.Line ?? ""),
      direction: String(s.Direction ?? ""),
      stations: String(s.Stations ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    }))
    // After recovery LTA may keep segments with empty station lists.
    .filter((s: AlertSegment) => s.line && s.stations.length);
  const messages = (Array.isArray(value.Message) ? value.Message : [])
    .map((m: Raw) => ({ content: String(m.Content ?? "").slice(0, 500), createdDate: String(m.CreatedDate ?? "") }))
    .filter((m: { content: string }) => m.content);
  return { status, segments, messages };
}

export function parseCrowd(body: unknown): Record<string, CrowdLevel> {
  const rows = (body as { value?: Raw[] })?.value;
  const out: Record<string, CrowdLevel> = {};
  if (!Array.isArray(rows)) return out;
  for (const r of rows) {
    const level = String(r.CrowdLevel ?? "NA");
    if (typeof r.Station === "string") out[r.Station] = (["l", "m", "h"].includes(level) ? level : "NA") as CrowdLevel;
  }
  return out;
}

/** Lines with an active alert, for banners and push. */
export function affectedLines(alerts: LineAlerts | null): string[] {
  if (!alerts) return [];
  return [...new Set(alerts.segments.map((s) => s.line))];
}

/** LTA alert line codes → ours (the airport branch and the old Circle Line extension included). */
const ALERT_LINE: Record<string, string> = { CGL: "EWL", CEL: "CCL" };
/** Lines whose sightings stay at their own platform while an alert is active (no propagation). */
export function pausedLines(alerts: LineAlerts | null): string[] {
  return [...new Set(affectedLines(alerts).map((l) => ALERT_LINE[l] ?? l))];
}

/**
 * Stale-while-revalidate: a request never waits on LTA while a value up to
 * 10 min old exists (it refreshes in the background); a cold miss waits at
 * most 1.5 s; failures are retried after 30 s, not on every request.
 */
export const LTA_COLD_WAIT_MS = 1500;
const cache = createSwrCache<unknown>({ ttlMs: TTL_MS, failTtlMs: 30_000, staleMaxMs: 10 * 60_000, coldWaitMs: LTA_COLD_WAIT_MS });
export function clearLtaCache() {
  cache.clear();
}

async function cachedGet(path: string, fetchImpl: typeof fetch = fetch, wait: "capped" | "full" = "capped"): Promise<unknown | null> {
  const key = process.env.LTA_ACCOUNT_KEY?.trim();
  if (!key) return null;
  return cache.get(
    path,
    async () => {
      const res = await fetchImpl(`${BASE}/${path}`, {
        headers: { AccountKey: key, accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok ? ((await res.json()) as unknown) : null;
    },
    wait,
  );
}

/** `wait: "full"` (the disruption cron) waits for LTA instead of giving up after 1.5 s. */
export async function lineAlerts(fetchImpl?: typeof fetch, opts: { wait?: "capped" | "full" } = {}): Promise<LineAlerts | null> {
  const body = await cachedGet("TrainServiceAlerts", fetchImpl, opts.wait);
  return body ? parseAlerts(body) : null;
}

/** LTA PCDRealTime TrainLine codes by platform-code prefix. */
const CROWD_LINE: Record<string, string> = { NS: "NSL", EW: "EWL", CG: "CGL", NE: "NEL", CC: "CCL", CE: "CEL", DT: "DTL", TE: "TEL" };

export async function crowdForStations(codes: string[], fetchImpl?: typeof fetch): Promise<Record<string, CrowdLevel> | null> {
  if (!process.env.LTA_ACCOUNT_KEY?.trim()) return null;
  const lines = [...new Set(codes.map((c) => CROWD_LINE[c.slice(0, 2)]).filter(Boolean))];
  const out: Record<string, CrowdLevel> = {};
  // One call per line, in parallel (Outram Park needs three).
  const bodies = await Promise.all(lines.map((line) => cachedGet(`PCDRealTime?TrainLine=${line}`, fetchImpl)));
  for (const body of bodies) {
    const levels = body ? parseCrowd(body) : {};
    for (const code of codes) if (levels[code]) out[code] = levels[code];
  }
  return out;
}
