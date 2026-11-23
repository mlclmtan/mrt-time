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
import { I18nProvider } from "./i18n";
import type { DirectionView } from "@/lib/predict/board-view";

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
