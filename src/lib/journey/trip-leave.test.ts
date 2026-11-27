/**
 * v3.2 Trip idle state: "Leave in m:ss" for the next departure he can still
 * catch; after a miss, the next catchable one (owner Home's
 * activeDeparture semantics, UX review problem 5).
 */
import { describe, expect, it } from "vitest";
import { activeDeparture, catchableArrivals, tripLeaveState, LEAVE_NOW_MS } from "./trip-helpers";
import { activeDeparture as panelActiveDeparture } from "@/components/owner/commute-panel";
import type { DepartureRow } from "./commute";
import { sgtInstant } from "../time";
import { clock } from "../format";

const at = (c: string) => sgtInstant("2026-11-10", c);
const row = (leave: string, board: string, extra: Partial<DepartureRow["rides"][0]> = {}): DepartureRow => ({
  leaveAt: at(leave),
  arriveAt: at(leave) + 30 * 60_000,
  best: at(leave) + 28 * 60_000,
  worst: at(leave) + 33 * 60_000,
  ranged: false,
  confidence: "high",
  rides: [{ line: "EWL", from: "EW17", to: "EW16", boardAt: at(board), waitMin: 1, ranged: false, confidence: "high", ...extra }],
});
const rows = [row("08:33", "08:42"), row("08:38", "08:47"), row("08:43", "08:52"), row("08:48", "08:57")];

describe("tripLeaveState", () => {
  it('before leave-by: "Leave in m:ss" for the first departure', () => {
    const s = tripLeaveState(rows, at("08:30"));
    expect(s).toMatchObject({ kind: "leave_in", ms: 3 * 60_000, missed: false });
    expect(s?.kind !== "departed" && clock(s!.row.leaveAt)).toBe("08:33");
  });

  it('"Leave now" in the last 30 s', () => {
    expect(tripLeaveState(rows, at("08:33") - LEAVE_NOW_MS)).toMatchObject({ kind: "leave_now", missed: false });
    expect(tripLeaveState(rows, at("08:33"))).toMatchObject({ kind: "leave_now" });
  });

  it("after a miss: the next catchable departure, flagged missed", () => {
    const s = tripLeaveState(rows, at("08:34"));
    expect(s).toMatchObject({ kind: "leave_in", ms: 4 * 60_000, missed: true });
    expect(s?.kind !== "departed" && clock(s!.row.leaveAt)).toBe("08:38");
  });

  it("every listed departure gone: Departed; none: null", () => {
    expect(tripLeaveState(rows, at("08:50"))).toEqual({ kind: "departed" });
    expect(tripLeaveState([], at("08:30"))).toBeNull();
  });

  it("uses the same rule as owner Home's commute panel", () => {
    for (const c of ["08:30", "08:33", "08:34", "08:39", "08:50"]) expect(activeDeparture(rows, null, at(c))).toBe(panelActiveDeparture(rows, null, at(c)));
  });
});

describe("catchableArrivals", () => {
  it("the trains of the catchable departures, not the platform's next train", () => {
    expect(catchableArrivals(rows, at("08:30")).map((a) => a.clock)).toEqual(["08:42", "08:47", "08:52"]);
    expect(catchableArrivals(rows, at("08:30"))[0]).toMatchObject({ inMin: 12, plusMinus: null });
  });

  it("after a miss the missed departure's train is gone", () => {
    expect(catchableArrivals(rows, at("08:34")).map((a) => a.clock)).toEqual(["08:47", "08:52", "08:57"]);
  });

  it("nothing left to catch → empty (the card falls back to the platform board)", () => {
    expect(catchableArrivals(rows, at("08:50"))).toEqual([]);
  });

  it("a ranged (headway-only) ride carries ± half its window", () => {
    const ranged = [row("08:33", "08:42", { ranged: true, boardUntil: at("08:48") })];
    expect(catchableArrivals(ranged, at("08:30"))[0].plusMinus).toBe(3);
  });
});
