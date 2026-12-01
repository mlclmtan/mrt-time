/**
 * UX review (12 Nov 2026) acceptance rows that can be checked without a
 * browser: nothing under 12px, the fixed tap targets ≥ 44px, no
 * hard-coded labels, the next three times on phones. Sizes on a device
 * are measured live (SPRINT-REPORT.md).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DirectionTimes } from "./board/direction-times";
import { SeenToday } from "./board/seen-today";
import { LanguageSwitch } from "./language-switch";
import { StationsList } from "./stations-list";
import { PlanCard } from "./plan/planner";
import { I18nProvider } from "./i18n";
import type { DirectionView } from "@/lib/predict/board-view";
import type { Plan } from "@/lib/journey/plan";

const ROOT = join(process.cwd(), "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f) ? [p] : [];
  });
}
/** Admin screens and the house-ad creatives (they mimic Google / Meta ad formats) are out of scope. */
const userFacing = [...files(join(ROOT, "components")), ...files(join(ROOT, "app"))].filter(
  (p) => !/[\\/]admin[\\/]/.test(p) && !/house-ad\.tsx$|creative-editor\.tsx$/.test(p),
);

describe("type: nothing under 12px", () => {
  it("no text-[9px] / text-[10px] / text-[11px] on user-facing screens", () => {
    const offenders = userFacing.filter((p) => /text-\[(9|10|11)px\]/.test(readFileSync(p, "utf8"))).map((p) => p.slice(ROOT.length));
    expect(offenders).toEqual([]);
  });

  it("main row titles on Stations, station page and Plan use text-[17px]", () => {
    // Stations row title
    const stationsHtml = renderToStaticMarkup(
      <I18nProvider locale="en">
        <StationsList initialTab="az" />
      </I18nProvider>,
    );
    expect(stationsHtml).toMatch(/<span[^>]*class="[^"]*text-\[17px\][^"]*"[^>]*>Tiong Bahru<\/span>/);

    // Station page direction row title
    const now = Date.parse("2026-11-18T02:00:00Z");
    const view: DirectionView = {
      state: "exact",
      arrivals: [{ at: now + 60_000, clock: "10:01", inMin: 1, plusMinus: null }],
      plusMinus: null,
      headwayMin: 5,
      unstable: false,
      reason: { code: "reading_ago", minutes: 2 },
    };
    const boardHtml = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DirectionTimes view={view} now={now} destination="Pasir Ris" />
      </I18nProvider>,
    );
    expect(boardHtml).toMatch(/<span[^>]*class="[^"]*text-\[17px\][^"]*"[^>]*>Pasir Ris<\/span>/);

    // Plan leg row titles
    const plan: Plan = {
      departAt: now,
      arriveAt: now + 20 * 60_000,
      best: now + 18 * 60_000,
      worst: now + 23 * 60_000,
      confidence: "high",
      legs: [
        { leg: { kind: "walk", min: 5 }, start: now, end: now + 5 * 60_000 },
        {
          leg: { kind: "ride", line: "EWL", from: "EW17", to: "EW16", direction: "TO_EAST", rideMin: 3, tip: "Door 3" },
          start: now + 5 * 60_000,
          boardAt: now + 7 * 60_000,
          end: now + 10 * 60_000,
          catch: "wait",
          slackMin: 2,
          estimate: false,
        },
      ],
    };
    const planHtml = renderToStaticMarkup(
      <I18nProvider locale="en">
        <PlanCard plan={plan} reminded={false} />
      </I18nProvider>,
    );
    expect(planHtml).toMatch(/<ol[^>]*class="[^"]*text-\[17px\][^"]*"/);
    expect(planHtml).toMatch(/<li[^>]*class="[^"]*text-\[17px\][^"]*"[^>]*>[\s\S]*Walk 5 min/);
    expect(planHtml).toMatch(/<div[^>]*class="[^"]*text-\[17px\][^"]*"[^>]*>[\s\S]*EW17 → EW16/);
  });
});

describe("tap targets ≥ 44px (the ones the review measured short)", () => {
  const src = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  it("header Sign in and 中文 switch", () => {
    expect(src("components/shell.tsx")).toMatch(/href\("\/sign-in"\)\}\s*className="[^"]*min-h-\[44px\]/);
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <LanguageSwitch />
      </I18nProvider>,
    );
    expect(html).toMatch(/min-h-\[44px\] min-w-\[44px\]/);
  });

  it("board Refresh, station nearby pills and FAQ questions", () => {
    expect(src("components/board/live-board.tsx")).toMatch(/onClick=\{\(\) => void refresh\(\)\}[\s\S]{0,120}min-h-\[44px\]/);
    const station = src("app/station/[slug]/page.tsx");
    expect(station.match(/inline-flex min-h-\[44px\] items-center rounded-full/g)).toHaveLength(2);
    expect(station).toMatch(/<summary className="cursor-pointer py-3 leading-5/);
  });

  it('"Trains seen today" opens from a 44px row (20px line + 24px padding)', () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <SeenToday trains={[{ at: Date.now(), how: "seen", spreadMin: 0 }]} />
      </I18nProvider>,
    );
    expect(html).toMatch(/<summary class="cursor-pointer py-3 leading-5/);
  });
});

describe("no hard-coded labels", () => {
  it("Cancel and Close come from the dictionary", () => {
    const offenders = userFacing.filter((p) => /aria-label="Close"|"Cancel"|"取消"/.test(readFileSync(p, "utf8"))).map((p) => p.slice(ROOT.length));
    expect(offenders).toEqual([]);
  });
});

describe("station board: the next three times on phones", () => {
  it("the two THEN times have a phone (compact) form, not only sm+", () => {
    const now = Date.parse("2026-11-18T02:00:00Z");
    const view: DirectionView = {
      state: "exact",
      arrivals: [
        { at: now + 60_000, clock: "10:01", inMin: 1, plusMinus: null },
        { at: now + 360_000, clock: "10:06", inMin: 6, plusMinus: null },
        { at: now + 660_000, clock: "10:11", inMin: 11, plusMinus: null },
      ],
      plusMinus: null,
      headwayMin: 5,
      unstable: false,
      reason: { code: "reading_ago", minutes: 2 },
    };
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DirectionTimes view={view} now={now} destination="Pasir Ris" />
      </I18nProvider>,
    );
    const compact = /<div[^>]*data-then-compact[^>]*>[\s\S]*?<\/div>/.exec(html)?.[0] ?? "";
    expect(compact).toContain("sm:hidden");
    expect(compact.replace(/<[^>]+>|<!-- -->/g, "")).toContain("10:06 · 10:11");
    expect(compact).toContain("text-[17px]");
  });
});
