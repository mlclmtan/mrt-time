/**
 * /api/predict and /api/board must never read whole tables. A recording
 * stand-in for the Neon HTTP client captures every SQL string.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "../db/schema";

const recorded: string[] = [];
const client = async (query: string) => {
  recorded.push(query);
  return { rows: [], fields: [], rowCount: 0, command: "SELECT", rowAsArray: true };
};
const db = drizzle(client as never, { schema });

vi.mock("../db", async (original) => ({
  ...(await original<typeof import("../db")>()),
  getDb: () => db,
}));

const { observationStore, clearWindowsCache } = await import("./observations");
const { clearPredictionCache } = await import("./prediction-cache");
const { clearRidesCache } = await import("./rides");
const { stationBoard, predictionData } = await import("./board");
const { saveReading } = await import("./readings");

const savedUrl = process.env.DATABASE_URL;
beforeEach(() => {
  recorded.length = 0;
  clearWindowsCache();
  clearPredictionCache();
  clearRidesCache();
  process.env.DATABASE_URL = "postgres://recording-only";
});
afterAll(() => {
  if (savedUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = savedUrl;
});

/** A read of a big table without a keyed WHERE clause is a full-table read. */
function fullTableReads(queries: string[]) {
  return queries.filter(
    (q) =>
      /from "(observation|event_log|trip_event|prediction_check)"/.test(q) &&
      !/ where .*"(station|line)" (in|=)/i.test(q),
  );
}

describe("observation queries", () => {
  it("are keyed by platform codes or lines and bounded in time", async () => {
    const store = observationStore(db);
    await store.forPlatforms(["EW16", "TE17"], Date.now());
    await store.forLines(["EWL"], Date.now());
    await store.near("EW17", "EWL", "TO_EAST", Date.now(), 30 * 60_000);
    expect(recorded[0]).toMatch(/where \("observation"\."station" in \(\$1, \$2\) and "observation"\."status" = \$3 and "observation"\."captured_at" >= \$4\)/);
    expect(recorded[0]).toMatch(/limit \$5/);
    expect(recorded[1]).toMatch(/"observation"\."line" in \(\$1\)/);
    expect(recorded[2]).toMatch(/"observation"\."station" = \$1 and "observation"\."line" = \$2/);
    expect(fullTableReads(recorded)).toEqual([]);
  });
});

describe("request paths", () => {
  it("/api/predict queries one platform and its line only", async () => {
    const { GET } = await import("@/app/api/predict/route");
    const res = await GET(new Request("http://x/api/predict?station=EW17&direction=TO_EAST"));
    expect(res.status).toBe(200);
    const observationReads = recorded.filter((q) => /from "observation"/.test(q));
    expect(observationReads).toHaveLength(2);
    expect(fullTableReads(recorded)).toEqual([]);
    const body = (await res.json()) as { prediction: { kind: string } };
    expect(["times", "range", "closed"]).toContain(body.prediction.kind);
  });

  it("/api/board queries the station's platforms and lines only", async () => {
    const { GET } = await import("@/app/api/board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park"));
    expect(res.status).toBe(200);
    expect(recorded.some((q) => /"observation"\."station" in \(\$1, \$2, \$3\)/.test(q))).toBe(true);
    expect(fullTableReads(recorded)).toEqual([]);
    const body = (await res.json()) as { board: { platforms: unknown[] } };
    expect(body.board.platforms).toHaveLength(3);
  });

  it("a cold Outram Park board issues at most 5 queries, all in one parallel batch", async () => {
    await stationBoard("outram-park");
    // Readings at the platforms + on the lines, sightings, settings, learned rides.
    expect(recorded.length).toBeLessThanOrEqual(5);
    expect(recorded.filter((q) => /select .* from "observation"/.test(q))).toHaveLength(2);
    expect(recorded.filter((q) => /from "train_sighting"/.test(q))).toHaveLength(1);
  });

  it("reads only the columns prediction uses (no device id, IP or provenance on readings)", async () => {
    await stationBoard("outram-park");
    const obs = recorded.find((q) => /from "observation"/.test(q))!;
    expect(obs).not.toMatch(/"device_id"|"ip_hash"|"origin"|"user_id"/);
    expect(obs).not.toMatch(/select \*/);
    const sight = recorded.find((q) => /from "train_sighting"/.test(q))!;
    expect(sight).not.toMatch(/"device_id"/);
  });

  it("a second visitor board within 15 s issues no queries; the owner's detail board always reads fresh", async () => {
    await stationBoard("outram-park");
    recorded.length = 0;
    await stationBoard("outram-park");
    expect(recorded).toEqual([]);
    await stationBoard("outram-park", Date.now(), { detail: true });
    expect(recorded.filter((q) => /from "(observation|train_sighting)"/.test(q))).toHaveLength(3);
  });

  it("stations on the same line share the line-wide reads", async () => {
    await stationBoard("tiong-bahru");
    recorded.length = 0;
    await stationBoard("redhill");
    // Only the new platform's own readings; EWL history and sightings come from the cache.
    expect(recorded.filter((q) => /from "(observation|train_sighting)"/.test(q))).toHaveLength(1);
  });

  it("saving a reading clears the shared read cache", async () => {
    await stationBoard("outram-park");
    await saveReading({ station: "EW16", direction: "TO_EAST", minutes: [2, 6] }, { source: "owner", status: "approved", now: Date.now() });
    recorded.length = 0;
    await stationBoard("outram-park");
    expect(recorded.filter((q) => /from "(observation|train_sighting)"/.test(q))).toHaveLength(3);
  });

  it("planning for a later time never uses the shared cache", async () => {
    const later = Date.now() + 2 * 3600_000;
    await predictionData(["EW16"], ["EWL"], later);
    await predictionData(["EW16"], ["EWL"], later);
    expect(recorded.filter((q) => /from "observation"/.test(q))).toHaveLength(4);
  });

  it("rejects unknown stations without touching the database", async () => {
    const { GET } = await import("@/app/api/board/route");
    expect((await GET(new Request("http://x/api/board?station=nope"))).status).toBe(404);
    expect(recorded).toEqual([]);
  });
});
