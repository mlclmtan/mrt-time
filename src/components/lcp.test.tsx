/**
 * v3.2 LCP: the largest first-screen element on `/` (visitor landing hero)
 * and `/trip` (the "Now" card) must paint straight from the server HTML —
 * no fade-in from opacity 0 — and heavy third parties wait for idle.
 * (No browser here: LCP itself is measured live, see SPRINT-REPORT.md.)
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Landing } from "./landing";
import { ConsentBanner } from "./analytics/consent-banner";
import { AnalyticsProvider } from "./analytics/analytics-provider";
import { I18nProvider } from "./i18n";
import { IdleWidgets } from "./voc/idle-widgets";
import { TripScreen } from "./trip/trip-screen";
import { makeT } from "@/lib/i18n";
import { thirdPartyScripts } from "@/lib/analytics/scripts";
import { commuteView, resolveTrip } from "@/lib/journey/commute";
import type { Leg, TrainSource } from "@/lib/journey/plan";
import { sgtInstant } from "@/lib/time";

const IDS = { gtmId: "GTM-ABC1234", gaId: "G-PROD12345", adsId: "AW-1234567", metaPixelId: "123456789012", clarityId: "abcd1234", adsenseClient: "ca-pub-1234567890123456" };

describe("LCP elements paint from the server HTML", () => {
  it("landing hero (`/`) has no opacity-0 entrance animation", () => {
    for (const variant of ["control", "countdown"]) {
      const html = renderToStaticMarkup(
        <I18nProvider locale="en">
          <Landing locale="en" t={makeT("en")} variant={variant} />
        </I18nProvider>,
      );
      expect(html).toContain("<h1");
      expect(html).not.toMatch(/class="[^"]*\brise\b/);
    }
  });

  it('Trip "Now" card (`/trip`) has no opacity-0 entrance animation', () => {
    const at = (clock: string) => sgtInstant("2026-11-10", clock);
    const legs: Leg[] = [
      { kind: "walk", min: 9 },
      { kind: "ride", line: "EWL", from: "EW17", to: "EW16", direction: "TO_EAST", rideMin: 3 },
      { kind: "walk", min: 5 },
    ];
    const journey = { id: 1, key: "home_to_office", name: "Home → Office", fromPlace: "home", toPlace: "office", legs, sheltered: false };
    const source: TrainSource = () => ({ kind: "times", times: Array.from({ length: 40 }, (_, i) => at("07:00") + i * 300_000), headwayMin: 5, confidence: "high" });
    const now = at("08:30");
    const view = commuteView(journey.key, legs, resolveTrip(journey, [], now).progress, source, now);
    const html = renderToStaticMarkup(
      <TripScreen journeys={[journey]} initialKey={journey.key} initialChoice={null} initialView={view} today={[]} />,
    );
    expect(html).not.toMatch(/class="[^"]*\brise\b/);
  });

  it("a first-time visitor's consent sheet is in the server HTML (server-read cookie), not added after hydration", () => {
    const render = (decided: boolean) =>
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <AnalyticsProvider locale="en" userType="visitor" experiments={{}} initialConsent={{ analytics: false, marketing: false, decided }}>
            <ConsentBanner />
          </AnalyticsProvider>
        </I18nProvider>,
      );
    expect(render(false)).toContain('aria-labelledby="consent-title"');
    expect(render(true)).not.toContain('aria-labelledby="consent-title"');
  });

  it("the feedback form and NPS prompt are not in the first render (idle-loaded)", () => {
    expect(renderToStaticMarkup(<IdleWidgets />)).toBe("");
  });
});

describe("third-party tags wait for idle", () => {
  it("the AdSense library and Clarity load lazily; the consent / GTM / Meta queues stay early", () => {
    const scripts = thirdPartyScripts({ analytics: true, marketing: true }, IDS);
    const lazy = Object.fromEntries(scripts.map((s) => [s.id, Boolean(s.lazy)]));
    expect(lazy).toMatchObject({ "consent-defaults": false, gtm: false, "meta-pixel": false, clarity: true, adsense: true });
    const npa = thirdPartyScripts({ analytics: true, marketing: false }, IDS);
    expect(npa.find((s) => s.id === "adsense-npa")?.lazy).toBeFalsy();
  });
});
