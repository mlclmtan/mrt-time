import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let currentHeaders = new Headers();

vi.mock("next/headers", () => ({
  headers: async () => currentHeaders,
  cookies: async () => ({
    get: () => undefined,
  }),
}));

import { SiteFooter, SiteHeader } from "./shell";
import { TabBar } from "./tab-bar";
import { VersionFooter } from "./version-footer";
import { OwnerHome, type Logged } from "./owner/owner-home";
import { Landing } from "./landing";
import { QuickEntry } from "./board/quick-entry";
import { PlatformPicker } from "./boarding/platform-picker";
import { I18nProvider } from "./i18n";
import { makeT } from "@/lib/i18n";
import { en, zhHant } from "@/lib/i18n/dict";
import { commuteView, resolveTrip } from "@/lib/journey/commute";
import type { Leg, TrainSource } from "@/lib/journey/plan";
import { sgtInstant } from "@/lib/time";
import SettingsLoading from "@/app/settings/loading";
import PlanLoading from "@/app/plan/loading";
import TripLoading from "@/app/trip/loading";
import StationsLoading from "@/app/stations/loading";
import StationLoading from "@/app/station/[slug]/loading";
import MeLoading from "@/app/me/loading";
import AddLoading from "@/app/add/loading";

const MIN_44_CLASS_RE =
  /(?:^|\s)(?:btn|field|min-h-\[(?:4[4-9]|[5-9]\d|\d{3})px\]|min-h-(?:11|12|14|16)|h-(?:11|12|\[(?:4[4-9]|[5-9]\d|\d{3})px\]))(?:\s|$)/;

type InteractiveEl = {
  tag: string;
  className: string;
  ariaLabel: string;
  text: string;
  raw: string;
};

/** Parse interactive HTML elements (`a`, `button`, `summary`, `select`, `input`) from static markup. */
function extractInteractive(html: string): InteractiveEl[] {
  const results: InteractiveEl[] = [];
  const voidRe = /<(input)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = voidRe.exec(html)) !== null) {
    const attrs = m[2];
    if (/type="hidden"/i.test(attrs)) continue;
    // Checkboxes wrapped in a ≥44px <label> use the label as their hit area.
    if (/type="checkbox"/i.test(attrs)) {
      const before = html.slice(Math.max(0, m.index - 200), m.index);
      const labelMatch = /<label\b([^>]*)>[^<]*$/i.exec(before);
      const labelClass = labelMatch ? (/\bclass="([^"]*)"/.exec(labelMatch[1])?.[1] ?? "") : "";
      if (MIN_44_CLASS_RE.test(labelClass)) continue;
    }
    const className = /\bclass="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const ariaLabel = /\baria-label="([^"]*)"/.exec(attrs)?.[1] ?? "";
    results.push({ tag: m[1].toLowerCase(), className, ariaLabel, text: "", raw: m[0] });
  }

  const pairedRe = /<(a|button|summary|select)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  while ((m = pairedRe.exec(html)) !== null) {
    const attrs = m[2];
    const className = /\bclass="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const ariaLabel = /\baria-label="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const text = m[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    results.push({ tag: m[1].toLowerCase(), className, ariaLabel, text, raw: m[0] });
  }
  return results;
}

function assertAllTapTargets(html: string, label: string) {
  const items = extractInteractive(html);
  expect(items.length, `${label} should render interactive elements`).toBeGreaterThan(0);
  for (const item of items) {
    expect(item.className, `${label}: <${item.tag}> "${item.text || item.ariaLabel}" missing ≥44px height class in "${item.className}"`).toMatch(
      MIN_44_CLASS_RE,
    );
    expect(item.text || item.ariaLabel, `${label}: <${item.tag}> has no visible text or aria-label: ${item.raw}`).toBeTruthy();
  }
}

describe("tap targets ≥ 44 px", () => {
  beforeEach(() => {
    currentHeaders = new Headers();
  });

  it("SiteHeader brand link, Sign in, and LanguageSwitch all have ≥ 44 px height classes", async () => {
    const headerSignedOut = await SiteHeader({ signedIn: false });
    const htmlOut = renderToStaticMarkup(<I18nProvider locale="en">{headerSignedOut}</I18nProvider>);
    assertAllTapTargets(htmlOut, "SiteHeader(signedOut)");

    const headerSignedIn = await SiteHeader({ signedIn: true });
    const htmlIn = renderToStaticMarkup(<I18nProvider locale="en">{headerSignedIn}</I18nProvider>);
    assertAllTapTargets(htmlIn, "SiteHeader(signedIn)");
  });

  it("SiteFooter links and FeedbackLink all have ≥ 44 px height classes", async () => {
    const footer = await SiteFooter();
    const html = renderToStaticMarkup(<I18nProvider locale="en">{footer}</I18nProvider>);
    assertAllTapTargets(html, "SiteFooter");
    expect(extractInteractive(html).length).toBe(7);
  });

  it("TabBar items all have ≥ 44 px height classes for owner and visitor", () => {
    for (const role of ["owner", null] as const) {
      const html = renderToStaticMarkup(
        <I18nProvider locale="en">
          <TabBar role={role} />
        </I18nProvider>,
      );
      assertAllTapTargets(html, `TabBar(${role ?? "visitor"})`);
    }
  });

  it("OwnerHome controls (including PlatformPicker, QuickEntry, TripTimeline, Planner) all have ≥ 44 px height classes", () => {
    const at = (c: string) => sgtInstant("2026-11-10", c);
    const legs: Leg[] = [
      { kind: "walk", min: 9 },
      { kind: "ride", line: "EWL", from: "EW17", to: "EW16", direction: "TO_EAST", rideMin: 3 },
      { kind: "transfer", min: 2, at: "outram-park" },
      { kind: "ride", line: "TEL", from: "TE17", to: "TE19", direction: "TO_BAYSHORE", rideMin: 3 },
      { kind: "walk", min: 5 },
    ];
    const every = (start: string, min: number) => Array.from({ length: 80 }, (_, i) => at(start) + i * min * 60_000);
    const timed: TrainSource = (leg) => ({
      kind: "times",
      times: every(leg.line === "EWL" ? "07:02" : "07:03", leg.line === "EWL" ? 5 : 6),
      headwayMin: 5,
      confidence: "high",
    });
    const journey = { key: "home_to_office", name: "Home → Office", fromPlace: "home", toPlace: "office", legs, sheltered: false };
    const taps: Logged[] = [
      { id: 1, kind: "board", at: at("10:14"), station: "EW17", line: "EWL", direction: "TO_EAST", journeyKey: "home_to_office" },
    ];

    for (const today of [[], taps] as Logged[][]) {
      const now = at("09:00");
      const view = commuteView("home_to_office", legs, resolveTrip(journey, today, now).progress, timed, now);
      const html = renderToStaticMarkup(
        <I18nProvider locale="en">
          <OwnerHome
            journeys={[journey]}
            initialKey="home_to_office"
            initialChoice={null}
            initialView={view}
            today={today}
            stations={[{ slug: "tiong-bahru", name: "Tiong Bahru" }]}
            remindersAvailable={false}
            defaultTime="09:00"
          />
        </I18nProvider>,
      );
      assertAllTapTargets(html, `OwnerHome(today=${today.length})`);
    }

    const openEntry = renderToStaticMarkup(
      <I18nProvider locale="en">
        <QuickEntry station="EW17" line="EWL" direction="TO_EAST" destination="Pasir Ris" startOpen />
      </I18nProvider>,
    );
    assertAllTapTargets(openEntry, "QuickEntry(open)");

    const openPicker = renderToStaticMarkup(
      <I18nProvider locale="en">
        <PlatformPicker value={{ station: "EW17", direction: "TO_EAST" }} onChange={() => {}} surface="home" startOpen />
      </I18nProvider>,
    );
    assertAllTapTargets(openPicker, "PlatformPicker(open)");
  });

  it("Visitor landing `/` links and buttons all have ≥ 44 px height classes", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <Landing locale="en" t={makeT("en")} variant="control" />
      </I18nProvider>,
    );
    assertAllTapTargets(html, "Landing");
  });
});

describe("i18n dictionary and localized aria-labels", () => {
  it("defines every key in both English and Traditional Chinese", () => {
    const enKeys = Object.keys(en) as (keyof typeof en)[];
    const zhKeys = Object.keys(zhHant) as (keyof typeof zhHant)[];
    expect(zhKeys.sort()).toEqual([...enKeys].sort());
    for (const k of enKeys) {
      expect(en[k].trim().length, `en["${k}"] empty`).toBeGreaterThan(0);
      expect(zhHant[k].trim().length, `zhHant["${k}"] empty`).toBeGreaterThan(0);
    }
  });

  it("has t9 navigation, loading, rail and leg keys in both languages", () => {
    const keys = [
      "nav.label",
      "settings.version",
      "loading.settings",
      "loading.plan",
      "loading.trip",
      "loading.stations",
      "loading.station",
      "loading.me",
      "loading.add",
      "trip.rail.done",
      "trip.rail.current",
      "trip.rail.next",
      "me.legMinutes",
    ] as const;
    for (const k of keys) {
      expect(en[k]).toBeTruthy();
      expect(zhHant[k]).toBeTruthy();
      expect(zhHant[k]).not.toBe(en[k]);
    }
  });

  it("renders TabBar, VersionFooter, and all 7 loading skeletons with localized aria-labels", async () => {
    for (const locale of ["en", "zh-Hant"] as const) {
      currentHeaders = new Headers(locale === "zh-Hant" ? { "x-mrt-locale": "zh-Hant" } : {});
      const t = makeT(locale);

      const tabHtml = renderToStaticMarkup(
        <I18nProvider locale={locale}>
          <TabBar role="owner" />
        </I18nProvider>,
      );
      expect(tabHtml).toContain(`aria-label="${t("nav.label")}"`);

      const versionHtml = renderToStaticMarkup(
        <I18nProvider locale={locale}>
          <VersionFooter />
        </I18nProvider>,
      );
      expect(versionHtml).toContain(`aria-label="${t("settings.version")}"`);

      const stationsLoadingHtml = renderToStaticMarkup(
        <I18nProvider locale={locale}>
          <StationsLoading />
        </I18nProvider>,
      );
      expect(stationsLoadingHtml).toContain(`aria-label="${t("loading.stations")}"`);

      const serverLoadings = [
        [SettingsLoading, "loading.settings"],
        [PlanLoading, "loading.plan"],
        [TripLoading, "loading.trip"],
        [StationLoading, "loading.station"],
        [MeLoading, "loading.me"],
        [AddLoading, "loading.add"],
      ] as const;
      for (const [Loader, key] of serverLoadings) {
        const el = await Loader();
        const html = renderToStaticMarkup(<I18nProvider locale={locale}>{el}</I18nProvider>);
        expect(html).toContain(`aria-label="${t(key)}"`);
      }
    }
  });

  it("no hard-coded English aria-label literals remain on user-facing screens", () => {
    const root = join(process.cwd(), "src");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f) ? [p] : [];
      });
    const userFiles = [...walk(join(root, "components")), ...walk(join(root, "app"))].filter(
      (p) => !/[\\/]admin[\\/]/.test(p),
    );
    const offenders = userFiles
      .filter((p) => /aria-label="[A-Za-z]/.test(readFileSync(p, "utf8")))
      .map((p) => p.slice(root.length));
    expect(offenders).toEqual([]);
  });
});
