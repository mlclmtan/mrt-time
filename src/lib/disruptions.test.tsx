import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import type { Leg } from "./journey/plan";
import type { LineAlerts } from "./server/lta";
import { checkDisruptions, disruptionView, journeyLines, linesOf, ourAlertLine, toDisruptionJourney } from "./disruptions";
import { pausedLines } from "./server/lta";
import { Planner } from "@/components/plan/planner";
import { DisruptionCheck } from "@/components/plan/disruption-check";

// Synthetic fixtures only.
const legs: Leg[] = [
  { kind: "walk", min: 9 },
  { kind: "ride", line: "EWL", from: "EW17", to: "EW16", direction: "TO_EAST", rideMin: 3 },
  { kind: "transfer", min: 2 },
  { kind: "ride", line: "TEL", from: "TE17", to: "TE19", direction: "TO_BAYSHORE", rideMin: 3 },
  { kind: "walk", min: 5 },
];
const home = toDisruptionJourney({ key: "home_to_office", name: "Home → Office", legs });
const viaNe = { key: "via_ne", name: "Via NEL", lines: ["NEL"] };
const alerts = (over: Partial<LineAlerts> = {}): LineAlerts => ({
  status: 2,
  segments: [{ line: "EWL", direction: "Both", stations: ["EW16", "EW17"] }],
  messages: [{ content: "Train fault between Outram Park and Tiong Bahru.", createdDate: "" }],
  ...over,
});
const NOW = 1_800_000_000_000;

describe("on-demand disruption check (pure)", () => {
  it("journey lines: ride lines once each, in order", () => {
    expect(journeyLines(legs)).toEqual(["EWL", "TEL"]);
    expect(home).toEqual({ key: "home_to_office", name: "Home → Office", lines: ["EWL", "TEL"] });
    expect(linesOf([home, viaNe, { ...viaNe, key: "x", lines: ["EWL"] }])).toEqual(["EWL", "TEL", "NEL"]);
  });

  it("only the journeys' lines count; clear when none is affected", () => {
    const hit = checkDisruptions(alerts(), ["EWL", "TEL"], NOW);
    expect(hit).toMatchObject({ feed: "ok", kind: "disruption", lines: ["EWL", "TEL"], message: "Train fault between Outram Park and Tiong Bahru." });
    expect(hit.hits).toEqual([{ line: "EWL", direction: "Both", stations: ["EW16", "EW17"] }]);
    const clear = checkDisruptions(alerts(), ["NEL"], NOW);
    expect(clear).toMatchObject({ feed: "ok", hits: [], kind: null, message: null, checkedAt: NOW });
    // Segments under LTA status 1 read as a delay.
    expect(checkDisruptions(alerts({ status: 1 }), ["EWL"], NOW).kind).toBe("delay");
    // null scope = every line.
    expect(checkDisruptions(alerts(), null, NOW).hits).toHaveLength(1);
  });

  it("maps LTA's airport branch (CGL) and CEL to our EWL / CCL, like the propagation pause", () => {
    expect(ourAlertLine("CGL")).toBe("EWL");
    expect(ourAlertLine("CEL")).toBe("CCL");
    expect(ourAlertLine("NSL")).toBe("NSL");
    const cgl = alerts({ segments: [{ line: "CGL", direction: "Changi Airport", stations: ["CG1", "CG2"] }] });
    expect(checkDisruptions(cgl, ["EWL"], NOW).hits[0]?.line).toBe("EWL");
    expect(pausedLines(cgl)).toEqual(["EWL"]);
  });

  it("no feed (key unset, LTA down) is 'unavailable', never 'clear'", () => {
    expect(checkDisruptions(null, ["EWL"], NOW)).toMatchObject({ feed: "unavailable", hits: [], kind: null });
    expect(disruptionView(checkDisruptions(null, ["EWL"], NOW), [home])).toEqual({ kind: "unavailable", checkedAt: NOW });
  });

  it("view: which saved journeys are hit, on which lines", () => {
    const view = disruptionView(checkDisruptions(alerts(), linesOf([home, viaNe]), NOW), [home, viaNe]);
    expect(view).toEqual({
      kind: "hit",
      checkedAt: NOW,
      severity: "disruption",
      lines: ["EWL"],
      journeys: [{ key: "home_to_office", name: "Home → Office", lines: ["EWL"] }],
      stations: ["EW16", "EW17"],
      message: "Train fault between Outram Park and Tiong Bahru.",
    });
    expect(disruptionView(checkDisruptions(alerts(), ["NEL"], NOW), [viaNe])).toEqual({ kind: "clear", checkedAt: NOW, lines: ["NEL"] });
  });
});

describe("Check disruptions button (signed-in owner, planner)", () => {
  const planner = (checkDisruptions: boolean) =>
    renderToStaticMarkup(
      <Planner stations={[]} journeys={[{ key: home.key, name: home.name, sheltered: false, lines: home.lines }]} defaultJourney={home.key} defaultTime="08:00" checkDisruptions={checkDisruptions} />,
    );

  it("shows a short 'Check disruptions' button above the planner form only when asked", () => {
    const html = planner(true);
    expect(html).toContain("Check disruptions");
    expect(html.indexOf("Check disruptions")).toBeLessThan(html.indexOf("<form"));
    expect(planner(false)).not.toContain("Check disruptions");
    // A 44 px touch target, full width on phones.
    expect(renderToStaticMarkup(<DisruptionCheck journeys={[home]} />)).toMatch(/<button type="button" class="btn btn-secondary min-h-11 w-full[^"]*sm:w-auto/);
  });

  it("never polls: no timers in the component; it fetches only from the tap handler", () => {
    const src = readFileSync(new URL("../components/plan/disruption-check.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/setInterval|setTimeout|useEffect|visibilitychange/);
    expect(src.match(/fetch\(/g)).toHaveLength(1);
    expect(src).toMatch(/\/api\/disruptions/);
  });
});

describe("no disruption schedule anywhere", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  it("qstash:schedules removes the old schedule and creates nothing", () => {
    const script = read("../../scripts/qstash-schedules.ts");
    expect(script).not.toMatch(/schedules\.create|cron:/);
    expect(script).toMatch(/deleteSchedulesTo\(/);
    expect(JSON.parse(read("../../package.json")).scripts["qstash:schedules"]).toBe("tsx scripts/qstash-schedules.ts");
  });

  it("the retired POST route sends no push and reads no database", () => {
    const route = read("../app/api/push/disruptions/route.ts");
    expect(route).not.toMatch(/sendToUser|getDb|@\/lib\/db|lineAlerts/);
    expect(route).toMatch(/deleteSchedulesTo\(/);
  });

  it("Vercel cron has no disruption job", () => {
    expect(read("../../vercel.json")).not.toMatch(/disruption/);
  });

  it("the on-demand route is not timed() (that writes api_metric rows)", () => {
    const route = read("../app/api/disruptions/route.ts");
    expect(route).not.toMatch(/import[^;]*\btimed\b/);
    expect(route).not.toMatch(/=\s*timed\(/);
  });
});
