import { eq } from "drizzle-orm";
import { headers, cookies } from "next/headers";
import { dbConfigured, getDb } from "../db";
import { experiment } from "../db/schema";
import { cache } from "react";
import { assignAll, BUCKET_COOKIE, DEFAULT_EXPERIMENTS, type ExperimentDef } from "../analytics/experiments";
import { createTtlCache } from "./swr-cache";

/** 60 s per instance; concurrent callers (the layout and the page on a cold instance) share one read. A failed read isn't cached. */
const defsCache = createTtlCache<ExperimentDef[]>(60_000, 1);

export async function activeExperiments(): Promise<ExperimentDef[]> {
  if (!dbConfigured()) return DEFAULT_EXPERIMENTS;
  return defsCache
    .get("active", async () => {
      const rows = await getDb().select().from(experiment).where(eq(experiment.active, true));
      return rows.length
        ? rows.map((r) => ({ key: r.key, active: r.active, variants: (r.variants as ExperimentDef["variants"]) ?? [] }))
        : DEFAULT_EXPERIMENTS;
    })
    .catch(() => DEFAULT_EXPERIMENTS);
}

export function clearExperimentsCache() {
  defsCache.clear();
}

const assignmentCache = new Map<string, { at: number; assignments: Record<string, string> }>();

/** Sticky assignments for this browser (bucket seed set by the proxy). Once per server render (layout + page). */
export const experimentAssignments = cache(readAssignments);

async function readAssignments(now = Date.now()): Promise<Record<string, string>> {
  const seed = (await headers()).get("x-mrt-bucket") || (await cookies()).get(BUCKET_COOKIE)?.value;
  if (!seed) return {};
  const cached = assignmentCache.get(seed);
  if (cached && now - cached.at < 60_000) {
    return cached.assignments;
  }
  const assignments = assignAll(seed, await activeExperiments());
  // One entry per browser seed: keep the map bounded on a long-lived instance.
  if (assignmentCache.size >= 5000) assignmentCache.clear();
  assignmentCache.set(seed, { at: now, assignments });
  return assignments;
}
