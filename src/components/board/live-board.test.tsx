import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  LiveBoard,
  computeDirectionView,
  defaultDirectionSelection,
  handleDirectionRowKeyDown,
  handleVoteClick,
  resolveDirectionSelection,
  shouldShowBoardingDock,
} from "./live-board";
import type { Board, BoardPlatform } from "@/lib/server/board";
import { sgtInstant } from "@/lib/time";

const rowSlice = (html: string, id: string) => {
  const attr = `data-direction-row="${id}"`;
  const idx = html.indexOf(attr);
  const start = html.lastIndexOf("<div role=\"button\"", idx);
  const nextRow = html.indexOf("data-direction-row=", idx + attr.length);
  const endArticle = html.indexOf("</article>", idx);
  const end = nextRow !== -1 && nextRow < endArticle ? nextRow : endArticle;
  return html.slice(start, end);
};

describe("LiveBoard (problem 2 & 7: compact station page & glanceable sizes)", () => {
  const now = sgtInstant("2026-11-10", "10:20");
  const samplePrediction = {
    kind: "times" as const,
    headwayMin: 5,
    waitMin: { min: 0, max: 5 },
    band: "weekday_offpeak" as const,
    unstable: false,
    confidence: "high" as const,
    basis: "historical" as const,
    arrivals: [
      { at: now + 2 * 60_000, inMin: 2, errMin: 1 },
      { at: now + 7 * 60_000, inMin: 7, errMin: 1 },
      { at: now + 12 * 60_000, inMin: 12, errMin: 1 },
    ],
    reason: { code: "historical_anchor" as const, params: { clock: "10:22", date: "2026-11-03" } },
  };
  const board: Board = {
    station: "outram-park",
    now,
    platforms: [
      {
        code: "EW16",
        line: "EWL",
        lineName: { en: "East–West Line", "zh-Hant": "東西線" },
        color: "#009645",
        inService: true,
        directions: [
          {
            key: "TO_EAST",
            label: { en: "towards Pasir Ris", "zh-Hant": "往巴西立" },
            board: { en: "Pasir Ris", "zh-Hant": "巴西立" },
            terminal: "EW1",
            prediction: samplePrediction,
            seenToday: [],
          },
        ],
      },
    ],
  };

  const multiPlatformBoard: Board = {
    station: "outram-park",
    now,
    platforms: [
      {
        code: "EW16",
        line: "EWL",
        lineName: { en: "East–West Line", "zh-Hant": "東西線" },
        color: "#009645",
        inService: true,
        directions: [
          {
            key: "TO_WEST",
            label: { en: "towards Tuas Link", "zh-Hant": "往大士連路" },
            board: { en: "Tuas Link", "zh-Hant": "大士連路" },
            terminal: "EW33",
            prediction: samplePrediction,
            seenToday: [],
          },
          {
            key: "TO_EAST",
            label: { en: "towards Pasir Ris", "zh-Hant": "往巴西立" },
            board: { en: "Pasir Ris", "zh-Hant": "巴西立" },
            terminal: "EW1",
            prediction: {
              ...samplePrediction,
              basis: "same_day",
              confidence: "high",
              arrivals: [
                { at: now + 2 * 60_000, inMin: 2, errMin: 0 },
                { at: now + 7 * 60_000, inMin: 7, errMin: 0 },
                { at: now + 12 * 60_000, inMin: 12, errMin: 1 },
              ],
              reason: { code: "reading_ago", params: { minutes: 1 } },
            },
            seenToday: [],
          },
        ],
      },
      {
        code: "TE17",
        line: "TEL",
        lineName: { en: "Thomson–East Coast Line", "zh-Hant": "湯申—東海岸線" },
        color: "#9d5b25",
        inService: true,
        directions: [
          {
            key: "TO_NORTH",
            label: { en: "towards Woodlands North", "zh-Hant": "往兀蘭北" },
            board: { en: "Woodlands North", "zh-Hant": "兀蘭北" },
            terminal: "TE1",
            prediction: samplePrediction,
            seenToday: [],
          },
          {
            key: "TO_SOUTH",
            label: { en: "towards Bayshore", "zh-Hant": "往碧灣" },
            board: { en: "Bayshore", "zh-Hant": "碧灣" },
            terminal: "TE29",
            prediction: samplePrediction,
            seenToday: [],
          },
        ],
      },
      {
        code: "NE3",
        line: "NEL",
        lineName: { en: "North East Line", "zh-Hant": "東北線" },
        color: "#9900aa",
        inService: true,
        directions: [
          {
            key: "TO_NORTH",
            label: { en: "towards Punggol", "zh-Hant": "往榜鵝" },
            board: { en: "Punggol", "zh-Hant": "榜鵝" },
            terminal: "NE17",
            prediction: samplePrediction,
            seenToday: [],
          },
        ],
      },
    ],
  };

  it("renders a compact direction block with destination and next three times on one row", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board, alerts: null, crowd: null }} />
    );
    expect(html).toContain("Pasir Ris");
    expect(html).toContain("10:22");
    expect(html).toContain("10:27");
    expect(html).toContain("10:32");
    expect(html).toContain("text-[17px]");
    expect(html).toContain("text-[15px]");
  });

  it("renders one docked thumb-zone bar with I boarded / Got off / Screen (>= 56 px) and no time chips", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board, alerts: null, crowd: null }} />
    );
    expect(html).toContain("data-boarding-dock");
    expect(html).toContain("I boarded");
    expect(html).toContain("Got off");
    expect(html).toContain("Screen");
    expect(html).toContain("min-h-[56px]");
    expect(html).toContain("flex-[2]");
    expect(html).toContain("text-[17px] font-bold");
    expect(html).toContain("sticky bottom-0 z-30 -mx-4");
    expect(html).not.toContain('aria-label="Now');
    expect(html).not.toContain("Other time");
  });

  it("collapses the Screen QuickEntry panel behind a >= 56px button initially", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board, alerts: null, crowd: null }} />
    );
    expect(html).toContain('aria-label="Screen says…"');
    expect(html).toContain("min-h-[56px]");
    expect(html).not.toContain("data-boarding-screen-panel");
    expect(html).not.toContain('aria-label="First train minutes"');
  });

  it("does not show disabled Save button on direction cards before anything is typed", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board, alerts: null, crowd: null }} />
    );
    expect(html).not.toContain(">Save</button>");
  });

  it("renders exactly ONE [data-boarding] dock per station page and removes inline buttons from direction rows", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board: multiPlatformBoard, alerts: null, crowd: null }} />
    );
    expect(html.match(/data-boarding=/g)).toHaveLength(1);
    expect(html.match(/data-boarding-dock/g)).toHaveLength(1);
    const dockStart = html.indexOf("data-boarding-dock");
    expect(html.slice(0, dockStart)).not.toContain("data-boarding=");
    expect(html).not.toContain("On a train to");
    expect(html).not.toContain("Tap when you get on or off");
    expect(html).toContain("Estimate");
    expect(html).toContain("chip");
  });

  it("renders 'in N min' as MAIN time (>= 32px, bold, LED) and clock time as secondary (>= 15px)", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board, alerts: null, crowd: null }} />
    );
    expect(html).toMatch(/text-\[32px\][^"]*font-bold[^"]*leading-none/);
    expect(html).toContain("2 min");
    expect(html).toMatch(/text-\[15px\][^"]*tabular/);
    expect(html).toContain("10:22");
    expect(html).toMatch(/text-\[17px\][^"]*font-semibold[^"]*text-muted/);
    expect(html).toContain("in 7 min · ≈10:27");
  });

  it("collapses NE (third) line card at Outram Park by default behind 'tap to expand' button", () => {
    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board: multiPlatformBoard, alerts: null, crowd: null }} />
    );
    expect(html).toContain("North East Line · tap to expand");
    expect(html).not.toContain("Punggol");
  });

  it("default selection picks the first direction in orderStationPlatforms order and never picks collapsed NE at Outram", () => {
    // Morning at Outram Park -> EW16:TO_EAST ("Pasir Ris") first
    const morningHtml = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board: multiPlatformBoard, alerts: null, crowd: null }} />
    );
    expect(morningHtml).toContain('data-boarding="EW16:TO_EAST"');
    const morningDock = morningHtml.slice(morningHtml.indexOf("data-boarding-dock"));
    expect(morningDock).toContain("EW16");
    expect(morningDock).toContain("Towards");
    expect(morningDock).toContain("Pasir Ris");

    // Selected row has role=button, tabIndex=0, aria-pressed=true, 3px led border, and Selected check chip
    const ewEastRow = rowSlice(morningHtml, "EW16:TO_EAST");
    expect(ewEastRow).toContain('role="button"');
    expect(ewEastRow).toContain('tabindex="0"');
    expect(ewEastRow).toContain('aria-pressed="true"');
    expect(ewEastRow).toContain("border-l-[3px]");
    expect(ewEastRow).toContain("border-l-led");
    expect(ewEastRow).toContain("Selected");
    expect(ewEastRow).toContain("min-h-[44px]");

    // Unselected row has aria-pressed=false and no Selected chip
    const ewWestRow = rowSlice(morningHtml, "EW16:TO_WEST");
    expect(ewWestRow).toContain('aria-pressed="false"');
    expect(ewWestRow).toContain("border-l-transparent");
    expect(ewWestRow).not.toContain("Selected");

    // Evening at Outram Park -> TE17:TO_NORTH ("Woodlands North") first
    const eveningNow = sgtInstant("2026-11-10", "18:20");
    const eveningBoard: Board = { ...multiPlatformBoard, now: eveningNow };
    const eveningHtml = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board: eveningBoard, alerts: null, crowd: null }} />
    );
    expect(eveningHtml).toContain('data-boarding="TE17:TO_NORTH"');
    const eveningDock = eveningHtml.slice(eveningHtml.indexOf("data-boarding-dock"));
    expect(eveningDock).toContain("TE17");
    expect(eveningDock).toContain("Woodlands North");

    // Collapsed NE3 at Outram Park can never be the default even when alone or first
    const neOnly: BoardPlatform[] = [multiPlatformBoard.platforms[2]];
    expect(defaultDirectionSelection(neOnly, "outram-park")).toBeNull();
    expect(defaultDirectionSelection([multiPlatformBoard.platforms[2], multiPlatformBoard.platforms[0]], "outram-park")).toEqual({
      code: "EW16",
      key: "TO_WEST",
    });
  });

  it("selecting another row moves the dock and updates the dock label and selected row mark", () => {
    const moved = resolveDirectionSelection(multiPlatformBoard.platforms, "outram-park", { code: "TE17", key: "TO_SOUTH" });
    expect(moved?.platform.code).toBe("TE17");
    expect(moved?.direction.key).toBe("TO_SOUTH");

    const html = renderToStaticMarkup(
      <LiveBoard
        slug="outram-park"
        initial={{ board: multiPlatformBoard, alerts: null, crowd: null }}
        initialSelected={{ code: "EW16", key: "TO_WEST" }}
      />
    );
    expect(html).toContain('data-boarding="EW16:TO_WEST"');
    const dock = html.slice(html.indexOf("data-boarding-dock"));
    expect(dock).toContain("Tuas Link");
    expect(dock).not.toContain("Pasir Ris");

    const ewWestChunk = rowSlice(html, "EW16:TO_WEST");
    expect(ewWestChunk).toContain('aria-pressed="true"');
    expect(ewWestChunk).toContain("border-l-led");
    expect(ewWestChunk).toContain("Selected");
    const ewEastChunk = rowSlice(html, "EW16:TO_EAST");
    expect(ewEastChunk).toContain('aria-pressed="false"');
    expect(ewEastChunk).not.toContain("Selected");
  });

  it("hides the dock when the selected direction's view state is closed", () => {
    const closedBoard: Board = {
      ...board,
      platforms: [
        {
          ...board.platforms[0],
          inService: false,
          directions: [
            {
              ...board.platforms[0].directions[0],
              prediction: {
                kind: "closed",
                headwayMin: 6,
                waitMin: { min: 0, max: 0 },
                band: "weekday_offpeak",
                unstable: false,
                confidence: "low",
                basis: "closed",
                arrivals: [],
                reason: { code: "not_running", params: {} },
              },
            },
          ],
        },
      ],
    };
    const { view } = computeDirectionView(closedBoard.platforms[0], closedBoard.platforms[0].directions[0], now, []);
    expect(view.state).toBe("closed");
    expect(shouldShowBoardingDock({ platform: closedBoard.platforms[0], direction: closedBoard.platforms[0].directions[0] }, view)).toBe(false);

    const html = renderToStaticMarkup(
      <LiveBoard slug="outram-park" initial={{ board: closedBoard, alerts: null, crowd: null }} />
    );
    expect(html).toContain("Not running now");
    expect(html).not.toContain("data-boarding-dock");
    expect(html).not.toContain("data-boarding=");
  });

  it("vote buttons stop propagation so they do not change the selected row, and Enter/Space on the row itself selects it", () => {
    const stopPropagation = vi.fn();
    const onVote = vi.fn();
    const onSelect = vi.fn();
    handleVoteClick({ stopPropagation }, onVote);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onVote).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    const row = {};
    const preventDefault = vi.fn();
    handleDirectionRowKeyDown({ key: "Enter", target: row, currentTarget: row, preventDefault }, onSelect);
    handleDirectionRowKeyDown({ key: " ", target: row, currentTarget: row, preventDefault }, onSelect);
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledTimes(2);

    // Keydown bubbling from a nested control (e.g. vote button) must not select the row
    handleDirectionRowKeyDown({ key: "Enter", target: {}, currentTarget: row, preventDefault }, onSelect);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});
