import { afterEach, describe, expect, it } from "vitest";
import { affectedLines, clearLtaCache, crowdForStations, lineAlerts, parseAlerts, parseCrowd, pausedLines } from "./lta";
import { parseTwoHour } from "./weather";

describe("LTA requests", () => {
  const savedKey = process.env.LTA_ACCOUNT_KEY;
  afterEach(() => {
    clearLtaCache();
    if (savedKey === undefined) delete process.env.LTA_ACCOUNT_KEY;
    else process.env.LTA_ACCOUNT_KEY = savedKey;
  });

  it("fetches crowd levels for several lines in parallel, not one after another", async () => {
    process.env.LTA_ACCOUNT_KEY = "test-key";
    let open = 0;
    let maxOpen = 0;
    const fetchImpl = (async (url: string) => {
      open++;
      maxOpen = Math.max(maxOpen, open);
      await new Promise((r) => setTimeout(r, 10));
      open--;
      const line = new URL(url).searchParams.get("TrainLine");
      const station = { EWL: "EW16", NEL: "NE3", TEL: "TE17" }[line ?? ""] ?? "X";
      return Response.json({ value: [{ Station: station, CrowdLevel: "m" }] });
    }) as unknown as typeof fetch;
    expect(await crowdForStations(["EW16", "NE3", "TE17"], fetchImpl)).toEqual({ EW16: "m", NE3: "m", TE17: "m" });
    expect(maxOpen).toBe(3);
  });

  it("board, station page and predictions share one alerts fetch (in-flight dedupe)", async () => {
    process.env.LTA_ACCOUNT_KEY = "test-key";
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return Response.json({ value: { Status: 1, AffectedSegments: [], Message: [] } });
    }) as unknown as typeof fetch;
    await Promise.all([lineAlerts(fetchImpl), lineAlerts(fetchImpl), lineAlerts(fetchImpl)]);
    expect(calls).toBe(1);
  });

  it("an LTA error is not retried on every request", async () => {
    process.env.LTA_ACCOUNT_KEY = "test-key";
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new Error("network down");
    }) as unknown as typeof fetch;
    expect(await lineAlerts(fetchImpl)).toBeNull();
    expect(await lineAlerts(fetchImpl)).toBeNull();
    expect(calls).toBe(1);
  });
});

// Synthetic payloads shaped like LTA DataMall / data.gov.sg responses.
describe("LTA DataMall parsers", () => {
  it("parses train service alerts and skips recovered empty segments", () => {
    const alerts = parseAlerts({
      value: {
        Status: 2,
        AffectedSegments: [
          { Line: "EWL", Direction: "Pasir Ris", Stations: "EW15,EW16,EW17", FreePublicBus: "EW15,EW16,EW17" },
          { Line: "TEL", Direction: "Both", Stations: "" },
        ],
        Message: [{ Content: "Delays between Tanjong Pagar and Tiong Bahru.", CreatedDate: "2026-11-02 08:00:00" }],
      },
    })!;
    expect(alerts.status).toBe(2);
    expect(alerts.segments).toEqual([{ line: "EWL", direction: "Pasir Ris", stations: ["EW15", "EW16", "EW17"] }]);
    expect(affectedLines(alerts)).toEqual(["EWL"]);
    expect(parseAlerts({})).toBeNull();
    expect(affectedLines(parseAlerts({ value: { Status: 1, AffectedSegments: [], Message: [] } }))).toEqual([]);
  });

  it("an alert pauses propagation on its line (airport branch counts as the EWL)", () => {
    const alerts = parseAlerts({ value: { Status: 2, AffectedSegments: [{ Line: "CGL", Direction: "Both", Stations: "CG1,CG2" }, { Line: "TEL", Direction: "Both", Stations: "TE17" }], Message: [] } });
    expect(pausedLines(alerts)).toEqual(["EWL", "TEL"]);
    expect(pausedLines(null)).toEqual([]);
  });

  it("parses crowd density levels", () => {
    expect(
      parseCrowd({ value: [{ Station: "EW16", CrowdLevel: "h" }, { Station: "EW17", CrowdLevel: "weird" }] }),
    ).toEqual({ EW16: "h", EW17: "NA" });
  });
});

describe("weather", () => {
  it("reads the latest 2-hour forecast per area", () => {
    expect(
      parseTwoHour({
        code: 0,
        data: {
          area_metadata: [],
          items: [{ forecasts: [{ area: "City", forecast: "Thundery Showers" }, { area: "Bukit Merah", forecast: "Cloudy" }] }],
        },
      }),
    ).toEqual({ City: "Thundery Showers", "Bukit Merah": "Cloudy" });
  });
});
