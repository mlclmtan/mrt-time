/**
 * CDN caching must never mix the owner's view with the visitors' one:
 * a cacheable (s-maxage) answer never reads the session, and anything
 * that does (detail=1, journeys, commute) is no-store.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; email: string; name: string; role: "owner" | "analyst" } } }));
const calls = vi.hoisted(() => ({ session: 0 }));

vi.mock("@/lib/auth/server", () => ({
  getSession: async () => {
    calls.session++;
    return session.current;
  },
}));
vi.mock("@/lib/server/board", () => ({
  stationBoard: async (slug: string, now: number, opts: { detail?: boolean; fresh?: boolean }) => ({ station: slug, now, platforms: [], opts }),
  platformPrediction: async (_s: string, _d: string, _at: number, opts: { fresh?: boolean }) => ({
    kind: "times",
    arrivals: [],
    reason: { code: "seen_ago", params: { minutes: 3 } },
    opts,
  }),
}));
vi.mock("@/lib/server/journeys", async (original) => ({
  ...(await original<typeof import("@/lib/server/journeys")>()),
  planJourney: async (legs: unknown[], _mode: string, _at: number, opts: { detail?: boolean; fresh?: boolean }) => ({ legs, plans: [], rain: null, alertLines: [], opts }),
  ownerJourneys: async () => [],
}));
vi.mock("@/lib/server/lta", () => ({ lineAlerts: async () => null, crowdForStations: async () => null }));

const OWNER = { user: { id: "u1", email: "owner@example.com", name: "Owner", role: "owner" as const } };
const cacheOf = (res: Response) => res.headers.get("cache-control") || "";

beforeEach(() => {
  session.current = null;
  calls.session = 0;
});

describe("/api/board cache headers", () => {
  it("anonymous board: CDN-cacheable 15 s, no session read, visitors' view", async () => {
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park"));
    expect(res.status).toBe(200);
    expect(cacheOf(res)).toBe("public, max-age=0, s-maxage=15, stale-while-revalidate=30");
    expect(calls.session).toBe(0);
    const body = (await res.json()) as { board: { opts: { detail: boolean } } };
    expect(body.board.opts.detail).toBe(false);
  });

  it("the owner without detail=1 gets the same public answer (never their detail on a cacheable URL)", async () => {
    session.current = OWNER;
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park"));
    expect(cacheOf(res)).toContain("s-maxage=15");
    const body = (await res.json()) as { board: { opts: { detail: boolean } } };
    expect(body.board.opts.detail).toBe(false);
  });

  it("detail=1: the owner's view, read fresh, no-store", async () => {
    session.current = OWNER;
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park&detail=1"));
    expect(cacheOf(res)).toMatch(/no-store/);
    expect(cacheOf(res)).not.toMatch(/s-maxage|public/);
    const body = (await res.json()) as { board: { opts: { detail: boolean; fresh: boolean } } };
    expect(body.board.opts).toEqual({ detail: true, fresh: true });
  });

  it("detail=1 without an owner session: public view, still no-store", async () => {
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park&detail=1"));
    expect(cacheOf(res)).toMatch(/no-store/);
    expect(((await res.json()) as { board: { opts: { detail: boolean } } }).board.opts.detail).toBe(false);
  });

  it("fresh=1 (after the rider's own tap) skips every cache", async () => {
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=outram-park&fresh=1"));
    expect(cacheOf(res)).toMatch(/no-store/);
    expect(((await res.json()) as { board: { opts: { fresh: boolean } } }).board.opts.fresh).toBe(true);
  });

  it("errors are never cached", async () => {
    const { GET } = await import("./board/route");
    const res = await GET(new Request("http://x/api/board?station=nope"));
    expect(res.status).toBe(404);
    expect(cacheOf(res)).toMatch(/no-store/);
  });
});

describe("/api/predict and /api/plan cache headers", () => {
  it("anonymous predict is cacheable; detail=1 is not", async () => {
    const { GET } = await import("./predict/route");
    expect(cacheOf(await GET(new Request("http://x/api/predict?station=EW17&direction=TO_EAST")))).toContain("s-maxage=15");
    session.current = OWNER;
    expect(cacheOf(await GET(new Request("http://x/api/predict?station=EW17&direction=TO_EAST&detail=1")))).toMatch(/no-store/);
  });

  it("a public plan is cacheable and never reads the session", async () => {
    const { GET } = await import("./plan/route");
    const res = await GET(new Request("http://x/api/plan?from=tiong-bahru&to=shenton-way&mode=depart"));
    expect(res.status).toBe(200);
    expect(cacheOf(res)).toContain("s-maxage=15");
    expect(calls.session).toBe(0);
  });

  it("a saved-journey plan is never cached", async () => {
    session.current = OWNER;
    const { GET } = await import("./plan/route");
    const res = await GET(new Request("http://x/api/plan?journey=home_to_office&mode=depart"));
    expect(cacheOf(res)).toMatch(/no-store/);
  });
});

describe("/api/commute", () => {
  it("is never cached", async () => {
    session.current = OWNER;
    const { GET } = await import("./commute/route");
    const res = await GET(new Request("http://x/api/commute?journey=home_to_office"));
    expect(cacheOf(res)).toMatch(/no-store/);
    expect(cacheOf(res)).not.toMatch(/s-maxage/);
  });
});
