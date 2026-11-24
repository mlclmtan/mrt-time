import { describe, expect, it } from "vitest";
import type { DisruptionCheck, DisruptionJourney } from "../disruptions";
import type { SessionUser } from "../auth/server";
import type { LineAlerts } from "./lta";
import { handleDisruptionCheck, parseLines, type DisruptionDeps } from "./disruptions";

// Synthetic fixtures only.
const NOW = 1_800_000_000_000;
const EWL_DOWN: LineAlerts = { status: 2, segments: [{ line: "EWL", direction: "Both", stations: ["EW16", "EW17"] }], messages: [{ content: "Train fault.", createdDate: "" }] };
const ALL_CLEAR: LineAlerts = { status: 1, segments: [], messages: [] };
const OWNER: SessionUser = { id: "u1", email: "owner@example.com", name: "Owner", role: "owner" };
const JOURNEYS: DisruptionJourney[] = [{ key: "home_to_office", name: "Home → Office", lines: ["EWL", "TEL"] }];

/** Fake deps that record the call order; `session` / `journeys` stand for the database. */
function setup(opts: { signedIn?: boolean; alerts?: LineAlerts | null | Error; user?: SessionUser | null } = {}) {
  const calls: string[] = [];
  const deps: DisruptionDeps = {
    signedIn: async () => (calls.push("signedIn"), opts.signedIn ?? true),
    alerts: async () => {
      calls.push("lta");
      if (opts.alerts instanceof Error) throw opts.alerts;
      return opts.alerts === undefined ? ALL_CLEAR : opts.alerts;
    },
    session: async () => (calls.push("db:session"), opts.user === undefined ? { user: OWNER } : opts.user ? { user: opts.user } : null),
    journeys: async () => (calls.push("db:journeys"), JOURNEYS),
    now: () => NOW,
  };
  const get = async (query = "") => {
    const res = await handleDisruptionCheck(new Request(`https://mrt.example/api/disruptions${query}`), deps);
    return { status: res.status, body: (await res.json()) as DisruptionCheck & { error?: string }, cache: res.headers.get("cache-control") };
  };
  const db = () => calls.filter((c) => c.startsWith("db:"));
  return { calls, get, db };
}

describe("GET /api/disruptions (on demand, LTA first)", () => {
  it("401 without a signed session cookie: no LTA call, no database", async () => {
    const s = setup({ signedIn: false });
    expect((await s.get("?lines=EWL")).status).toBe(401);
    expect(s.calls).toEqual(["signedIn"]);
  });

  it("all clear with cached journey lines: LTA only, never the database", async () => {
    const s = setup();
    const { status, body, cache } = await s.get("?lines=EWL,TEL");
    expect(status).toBe(200);
    expect(cache).toContain("no-store");
    expect(body).toMatchObject({ feed: "ok", lines: ["EWL", "TEL"], hits: [], kind: null, checkedAt: NOW });
    expect(s.calls).toEqual(["signedIn", "lta"]);
  });

  it("a disruption on a cached line is answered without the database too", async () => {
    const s = setup({ alerts: EWL_DOWN });
    const { body } = await s.get("?lines=EWL,TEL");
    expect(body).toMatchObject({ kind: "disruption", hits: [{ line: "EWL", stations: ["EW16", "EW17"] }], message: "Train fault." });
    expect(body.journeys).toBeUndefined();
    expect(s.db()).toEqual([]);
  });

  it("no cached lines and nothing affected on the network: still no database", async () => {
    const s = setup();
    const { body } = await s.get();
    expect(body).toMatchObject({ feed: "ok", lines: null, hits: [] });
    expect(s.calls).toEqual(["signedIn", "lta"]);
  });

  it("feed unavailable (key unset, LTA down or throwing): 'unavailable', no database", async () => {
    for (const alerts of [null, new Error("timeout")]) {
      const s = setup({ alerts });
      expect((await s.get()).body).toMatchObject({ feed: "unavailable", hits: [] });
      expect(s.db()).toEqual([]);
    }
  });

  it("no cached lines and something affected: LTA first, then the owner's journeys (returned for the client to cache)", async () => {
    const s = setup({ alerts: EWL_DOWN });
    const { body } = await s.get();
    expect(s.calls).toEqual(["signedIn", "lta", "db:session", "db:journeys"]);
    expect(body).toMatchObject({ kind: "disruption", lines: ["EWL", "TEL"], journeys: JOURNEYS });
  });

  it("the database path needs a live session; non-owners get every line", async () => {
    expect((await setup({ alerts: EWL_DOWN, user: null }).get()).status).toBe(401);
    const analyst = setup({ alerts: EWL_DOWN, user: { ...OWNER, role: "analyst" } });
    const { body } = await analyst.get();
    expect(body).toMatchObject({ lines: null, hits: [{ line: "EWL" }] });
    expect(analyst.calls).not.toContain("db:journeys");
  });

  it("lines param: known codes only, once each; empty means nothing cached", () => {
    expect(parseLines("EWL, tel,EWL,FOO")).toEqual(["EWL", "TEL"]);
    expect(parseLines("")).toBeNull();
    expect(parseLines(null)).toBeNull();
    expect(parseLines("FOO")).toEqual([]);
  });
});
