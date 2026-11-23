import { describe, expect, it } from "vitest";
import { boardUrl, needsFirstBoardFetch, planUrl } from "./board-fetch";

describe("board / plan client URLs", () => {
  it("only the owner asks for detail; fresh follows the rider's own write", () => {
    expect(boardUrl("outram-park")).toBe("/api/board?station=outram-park");
    expect(boardUrl("outram-park", { owner: true })).toBe("/api/board?station=outram-park&detail=1");
    expect(boardUrl("outram-park", { fresh: true })).toBe("/api/board?station=outram-park&fresh=1");
  });

  it("public plans carry the view flags; saved-journey plans don't need them", () => {
    expect(planUrl("mode=depart&from=a&to=b", { owner: true })).toBe("/api/plan?mode=depart&from=a&to=b&detail=1");
    expect(planUrl("mode=depart&journey=home_to_office", { owner: true })).toBe("/api/plan?mode=depart&journey=home_to_office");
  });

  it("a visitor doesn't refetch the board the server rendered a moment ago; the owner always does (detail)", () => {
    const t = 1_000_000;
    expect(needsFirstBoardFetch(t, t + 5_000, false)).toBe(false);
    expect(needsFirstBoardFetch(t, t + 25_000, false)).toBe(true);
    expect(needsFirstBoardFetch(null, t, false)).toBe(true);
    expect(needsFirstBoardFetch(t, t + 5_000, true)).toBe(true);
  });
});
