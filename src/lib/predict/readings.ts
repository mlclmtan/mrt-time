/** Public-reading moderation: auto-approve readings that agree with known data. */
import { MINUTE } from "../time";
import { readingHeadway } from "./bands";
import type { Observation, ReadingStatus } from "./types";

export const CONSISTENCY_TOLERANCE_MIN = 2;
export const CONSISTENCY_WINDOW_MIN = 30;

/** Arrival instants a reading implies, stepped by its headway around `at`. */
function impliedArrivals(obs: Observation, around: number): number[] {
  const shown = obs.minutes.map((m) => obs.capturedAt + m * MINUTE);
  const headway = readingHeadway(obs);
  if (!headway) return shown;
  const out = [...shown];
  const span = CONSISTENCY_WINDOW_MIN + 15;
  for (let t = shown[shown.length - 1] + headway * MINUTE; t <= around + span * MINUTE; t += headway * MINUTE)
    out.push(t);
  for (let t = shown[0] - headway * MINUTE; t >= around - span * MINUTE; t -= headway * MINUTE) out.push(t);
  return out;
}

export type Candidate = Pick<Observation, "station" | "line" | "direction" | "capturedAt" | "minutes">;

/**
 * Approved when the candidate's next train lands within ±2 min of a train
 * implied by an approved reading for the same platform taken within the same
 * 30-min window (or of a predicted same-day arrival); pending otherwise.
 */
export function autoApprovalStatus(
  candidate: Candidate,
  approved: Observation[],
  predictedArrivals: number[] = [],
): ReadingStatus {
  if (!candidate.minutes.length) return "pending";
  const next = candidate.capturedAt + candidate.minutes[0] * MINUTE;
  const tol = CONSISTENCY_TOLERANCE_MIN * MINUTE;
  const peers = approved.filter(
    (o) =>
      o.status === "approved" &&
      o.station === candidate.station &&
      o.line === candidate.line &&
      o.direction === candidate.direction &&
      Math.abs(o.capturedAt - candidate.capturedAt) <= CONSISTENCY_WINDOW_MIN * MINUTE,
  );
  const consistent =
    peers.some((o) => impliedArrivals(o, candidate.capturedAt).some((t) => Math.abs(t - next) <= tol)) ||
    predictedArrivals.some((t) => Math.abs(t - next) <= tol);
  return consistent ? "approved" : "pending";
}

/**
 * A public "I boarded" / "Got off" is approved when a train already known at
 * that platform — vouched for by the owner / Hermes (or two public networks
 * that agree), here or propagated, recorded within 30 min — is within ±2 min
 * of it (plus that train's error beyond 1 min). Other public taps never
 * approve each other on their own.
 */
export function sightingApprovalStatus(candidateAt: number, known: { at: number; seenAt: number; errMin: number; source?: string; corroborated?: boolean }[]): ReadingStatus {
  const tol = CONSISTENCY_TOLERANCE_MIN * MINUTE;
  // Only trains the owner / Hermes / an agreed public pair vouch for can approve a public tap.
  const consistent = known.some(
    (t) =>
      (t.source !== "public" || t.corroborated) &&
      Math.abs(t.seenAt - candidateAt) <= CONSISTENCY_WINDOW_MIN * MINUTE &&
      Math.abs(t.at - candidateAt) <= tol + Math.max(0, t.errMin - 1) * MINUTE,
  );
  return consistent ? "approved" : "pending";
}

/* ---------- Rate limiting (device + daily IP hash, and the IP hash alone) ---------- */

export const PUBLIC_READING_LIMIT = 10;
/** Per network (daily IP hash) whatever device id is sent: rotating ids can't get around it. */
export const PUBLIC_IP_LIMIT = 20;
export const RATE_WINDOW_MS = 60 * MINUTE;

export function rateLimitKey(deviceId: string | null | undefined, ipHash: string | null | undefined) {
  return `${(deviceId || "nodevice").slice(0, 64)}:${(ipHash || "noip").slice(0, 64)}`;
}
export function ipRateLimitKey(ipHash: string | null | undefined) {
  return `ip:${(ipHash || "noip").slice(0, 64)}`;
}

/**
 * Both public buckets: 10/hour per device + network and 20/hour per network
 * (the device id is client-supplied, so it alone can't be the limit).
 */
export async function hitPublicLimits(
  limiters: { device: RateLimiter; ip: RateLimiter },
  deviceId: string | null | undefined,
  ipHash: string | null | undefined,
  now: number,
): Promise<{ allowed: boolean; bucket?: "ip" | "device" }> {
  // Both buckets in one round-trip time (a refused request may count in both; it is refused anyway).
  const [ip, device] = await Promise.all([
    limiters.ip.hit(ipRateLimitKey(ipHash), now),
    limiters.device.hit(rateLimitKey(deviceId, ipHash), now),
  ]);
  if (!ip.allowed) return { allowed: false, bucket: "ip" };
  return device.allowed ? { allowed: true } : { allowed: false, bucket: "device" };
}

export interface RateLimiter {
  /** Records one hit and says whether it is allowed. */
  hit(key: string, now: number): Promise<{ allowed: boolean; remaining: number }>;
}

/** In-memory sliding window (tests and single-instance fallback). */
export class MemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limit = PUBLIC_READING_LIMIT,
    private windowMs = RATE_WINDOW_MS,
  ) {}
  async hit(key: string, now: number) {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0 };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, remaining: this.limit - recent.length };
  }
}
