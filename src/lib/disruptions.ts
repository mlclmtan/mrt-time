/**
 * On-demand disruption check (v3.3, pure part, safe in the browser).
 *
 * The owner taps "Check disruptions"; GET /api/disruptions answers from
 * LTA's Train Service Alerts for their saved journeys' lines. There is no
 * schedule, no push and no polling: the old 5-minute QStash check kept the
 * Neon database awake most of the day.
 */
import type { Leg } from "./journey/plan";
import type { LineAlerts } from "./server/lta";

export const BUS_APP_URL = "https://bus.91208274.xyz";

/** LTA alert line codes → ours (the airport branch and the old Circle Line extension included). */
const ALERT_LINE: Record<string, string> = { CGL: "EWL", CEL: "CCL" };
export function ourAlertLine(code: string): string {
  return ALERT_LINE[code] ?? code;
}

export type DisruptionHit = { line: string; direction: string; stations: string[] };
/** A saved journey as the check needs it (what the client caches). */
export type DisruptionJourney = { key: string; name: string; lines: string[] };

export type DisruptionCheck = {
  /** When the server answered (ms). */
  checkedAt: number;
  /** "unavailable": LTA unreachable, key unset or rejected, so nothing is known. */
  feed: "ok" | "unavailable";
  /** Lines the answer covers (the journeys' lines); null = every line. */
  lines: string[] | null;
  /** Affected segments on those lines, in our line codes; empty when clear. */
  hits: DisruptionHit[];
  /** LTA status 2 = disrupted; affected segments under status 1 read as a delay. */
  kind: "disruption" | "delay" | null;
  /** LTA's first message, only while something on these lines is affected. */
  message: string | null;
  /** Saved journeys, only when the server had to read them (nothing cached): cache these. */
  journeys?: DisruptionJourney[];
};

/** The lines a journey rides, in order, once each. */
export function journeyLines(legs: readonly Leg[]): string[] {
  return [...new Set(legs.flatMap((l) => (l.kind === "ride" ? [l.line] : [])))];
}

/** A saved journey as the check (and the client cache) needs it. */
export function toDisruptionJourney(j: { key: string; name: string; legs: readonly Leg[] }): DisruptionJourney {
  return { key: j.key, name: j.name, lines: journeyLines(j.legs) };
}

/** Every line across the journeys, once each (what the client sends as `lines`). */
export function linesOf(journeys: readonly DisruptionJourney[]): string[] {
  return [...new Set(journeys.flatMap((j) => j.lines))];
}

export function checkDisruptions(alerts: LineAlerts | null, lines: readonly string[] | null, now: number): DisruptionCheck {
  const scope = lines ? [...lines] : null;
  if (!alerts) return { checkedAt: now, feed: "unavailable", lines: scope, hits: [], kind: null, message: null };
  const hits = alerts.segments
    .map((s) => ({ line: ourAlertLine(s.line), direction: s.direction, stations: [...s.stations] }))
    .filter((s) => !scope || scope.includes(s.line));
  const affected = hits.length > 0;
  return {
    checkedAt: now,
    feed: "ok",
    lines: scope,
    hits,
    kind: affected ? (alerts.status === 2 ? "disruption" : "delay") : null,
    message: affected ? (alerts.messages[0]?.content ?? null) : null,
  };
}

/** What the button shows: per saved journey, which of its lines are affected. */
export type DisruptionView =
  | { kind: "unavailable"; checkedAt: number }
  | { kind: "clear"; checkedAt: number; lines: string[] | null }
  | {
      kind: "hit";
      checkedAt: number;
      severity: "disruption" | "delay";
      lines: string[];
      journeys: { key: string; name: string; lines: string[] }[];
      stations: string[];
      message: string | null;
    };

export function disruptionView(result: DisruptionCheck, journeys: readonly DisruptionJourney[]): DisruptionView {
  const { checkedAt } = result;
  if (result.feed === "unavailable") return { kind: "unavailable", checkedAt };
  if (!result.hits.length || !result.kind) return { kind: "clear", checkedAt, lines: result.lines };
  const lines = [...new Set(result.hits.map((h) => h.line))].sort();
  return {
    kind: "hit",
    checkedAt,
    severity: result.kind,
    lines,
    journeys: journeys.flatMap((j) => {
      const on = j.lines.filter((l) => lines.includes(l));
      return on.length ? [{ key: j.key, name: j.name, lines: on }] : [];
    }),
    stations: [...new Set(result.hits.flatMap((h) => h.stations))],
    message: result.message,
  };
}
