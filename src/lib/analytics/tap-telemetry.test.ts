/**
 * v3.2: the owner logged a boarding but no trip_tap / tap_correction /
 * tap_undo ever arrived. These events are now stored first-party without
 * consent (aggregate-only) and fired from every tap surface at the tap.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSENT_FREE_EVENTS, isFirstPartyOnly, shouldSend, validateEvent } from "./events";
import { buildEventRow } from "./ingest";
import { metaEventFor } from "./mapping";
import { trackTripTap, tripTapProps, type TripTapSurface } from "../journey/trip-helpers";

const NONE = { analytics: false, marketing: false };
const ANALYTICS = { analytics: true, marketing: false };
const MARKETING = { analytics: false, marketing: true };

describe("where an event may go (shouldSend)", () => {
  it("tap events are stored first-party without consent, never sent to GA/Meta without it", () => {
    for (const name of ["trip_tap", "tap_correction", "tap_undo"]) {
      expect(shouldSend(name, NONE)).toEqual({ firstParty: true, thirdParty: false });
      expect(shouldSend(name, ANALYTICS)).toEqual({ firstParty: true, thirdParty: true });
    }
  });

  it("health events: first-party always, third-party never", () => {
    for (const name of ["client_error", "unclean_exit", "long_tasks", "tap_queue"]) {
      expect(shouldSend(name, NONE)).toEqual({ firstParty: true, thirdParty: false });
      expect(shouldSend(name, ANALYTICS)).toEqual({ firstParty: true, thirdParty: false });
      expect(shouldSend(name, MARKETING)).toEqual({ firstParty: true, thirdParty: false });
    }
  });

  it("everything else still needs consent", () => {
    for (const name of ["page_view", "station_view", "boarded_logged", "planner_query", "log_trip_event"]) {
      expect(shouldSend(name, NONE)).toEqual({ firstParty: false, thirdParty: false });
      expect(shouldSend(name, ANALYTICS)).toEqual({ firstParty: true, thirdParty: true });
    }
  });

  it("the consent-free list is health + the three tap events only, and none of them maps to Meta", () => {
    expect([...CONSENT_FREE_EVENTS].sort()).toEqual(["client_error", "long_tasks", "tap_correction", "tap_queue", "tap_undo", "trip_tap", "unclean_exit"]);
    expect(isFirstPartyOnly("trip_tap")).toBe(false);
    expect(metaEventFor("trip_tap", {})).toBeNull();
    expect(metaEventFor("tap_undo", {})).toBeNull();
  });
});

describe("server storage without consent", () => {
  const ctx = { headers: new Headers({ "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1" }), userType: "owner" as const, now: Date.now(), origin: "https://x" };
  it("an unconsented trip_tap is stored aggregate-only, with no device or session id", () => {
    const row = buildEventRow(
      {
        name: "trip_tap",
        props: { step: "boarded", journey_type: "owner_saved", ms_since_view: 4200, surface: "trip" },
        event_id: "evt-12345678",
        device_id: null,
        session_id: null,
        route: "/trip",
        consent: NONE,
      },
      ctx,
    );
    expect(row.ok).toBe(true);
    if (!row.ok) return;
    expect(row.row.aggregateOnly).toBe(true);
    expect(row.row.deviceId).toBeNull();
    expect(row.row.sessionId).toBeNull();
    expect(row.capi).toBeUndefined();
  });

  it("tap_correction and tap_undo are accepted the same way", () => {
    for (const [name, props] of [["tap_correction", { minutes: -2 }], ["tap_undo", {}]] as const) {
      const row = buildEventRow({ name, props, event_id: "evt-87654321", route: "/station/outram-park", consent: NONE }, ctx);
      expect(row.ok && row.row.aggregateOnly).toBe(true);
    }
  });
});

describe("trip_tap from every tap surface", () => {
  const surfaces: TripTapSurface[] = ["trip", "home", "station", "log"];
  const kinds = ["board", "alight", "at_platform", "door", "desk", "boarded", "alighted"];

  it("every surface × kind gives props that pass the event schema", () => {
    for (const surface of surfaces)
      for (const kind of kinds)
        for (const userType of ["owner", "visitor"]) {
          const props = tripTapProps(kind, { userType, viewedAt: 1_000, at: 5_432.7, surface });
          expect(validateEvent("trip_tap", props).ok, `${surface}/${kind}/${userType}`).toBe(true);
        }
  });

  it("maps the step and keeps the saved journey to the owner's Trip / Home", () => {
    expect(tripTapProps("board", { userType: "owner", viewedAt: 0, at: 10, surface: "trip" })).toMatchObject({ step: "boarded", journey_type: "owner_saved", ms_since_view: 10 });
    expect(tripTapProps("alighted", { userType: "owner", viewedAt: 0, at: 10, surface: "station" })).toMatchObject({ step: "alighted", journey_type: "public" });
    expect(tripTapProps("boarded", { userType: "visitor", viewedAt: 0, at: 10, surface: "station" })).toMatchObject({ step: "boarded", journey_type: "public" });
    expect(tripTapProps("desk", { userType: "owner", viewedAt: 0, at: 10, surface: "home" }).step).toBe("arrived");
  });

  it("ms_since_view is a whole number in 0..24 h even with a missing or future view time", () => {
    expect(tripTapProps("board", { userType: "owner", viewedAt: null, at: 10, surface: "trip" }).ms_since_view).toBe(0);
    expect(tripTapProps("board", { userType: "owner", viewedAt: 50, at: 10, surface: "trip" }).ms_since_view).toBe(0);
    expect(tripTapProps("board", { userType: "owner", viewedAt: 0, at: 9e9, surface: "trip" }).ms_since_view).toBe(86_400_000);
  });

  it("trackTripTap calls track once with a valid trip_tap", () => {
    const calls: { name: string; props: unknown }[] = [];
    trackTripTap((name, props) => calls.push({ name, props }), "board", { userType: "owner", viewedAt: 0, at: 1234, surface: "trip" });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("trip_tap");
    expect(validateEvent("trip_tap", calls[0].props).ok).toBe(true);
  });

  it("each tap surface calls trackTripTap before its network call", () => {
    const sources: [string, RegExp][] = [
      ["src/components/trip/trip-screen.tsx", /async function logTap[\s\S]*?trackTripTap\([\s\S]*?fetch\("\/api\/trip-events"/],
      ["src/components/owner/owner-home.tsx", /async function log\([\s\S]*?trackTripTap\([\s\S]*?fetch\("\/api\/trip-events"/],
      ["src/components/boarding/boarding-buttons.tsx", /async function log\([\s\S]*?trackTripTap\([\s\S]*?await save\(/],
    ];
    for (const [file, pattern] of sources) expect(readFileSync(file, "utf8"), file).toMatch(pattern);
    // Undo / "Wrong time?" fire before their network calls too.
    for (const file of ["src/components/trip/trip-screen.tsx", "src/components/owner/owner-home.tsx", "src/components/boarding/boarding-buttons.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(/track\("tap_undo", \{\}\)/);
      expect(src, file).toMatch(/track\("tap_correction", \{ minutes: /);
    }
  });
});
