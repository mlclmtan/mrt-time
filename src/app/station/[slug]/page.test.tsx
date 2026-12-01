import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let currentHeaders = new Headers();
const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; email: string; name: string; role: "owner" | "analyst" } } }));

vi.mock("@/lib/auth/server", () => ({ getSession: async () => session.current }));

vi.mock("next/headers", () => ({
  headers: async () => currentHeaders,
  cookies: async () => ({
    get: () => undefined,
  }),
}));

import StationPage from "./page";
import { I18nProvider } from "@/components/i18n";
import { AnalyticsProvider } from "@/components/analytics/analytics-provider";

describe("StationPage (/station/[slug])", () => {
  beforeEach(() => {
    currentHeaders = new Headers();
    session.current = null;
  });

  async function render(userType: "visitor" | "owner" | "analyst") {
    // Inside service hours (10:00 SGT) so every direction shows its boarding buttons.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-18T02:00:00Z"));
    session.current = userType === "visitor" ? null : { user: { id: "u1", email: "o@example.com", name: "O", role: userType } };
    const pageEl = await StationPage({ params: Promise.resolve({ slug: "outram-park" }) });
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <AnalyticsProvider locale="en" userType={userType} experiments={{}}>
          {pageEl}
        </AnalyticsProvider>
      </I18nProvider>,
    );
    vi.useRealTimers();
    return html;
  }

  it("visitors: both ad slots come after the whole board (never between it and the boarding buttons)", async () => {
    const html = await render("visitor");
    const lastBoardingButtons = html.lastIndexOf("data-boarding=");
    const firstAd = html.indexOf("data-ad-placement=");
    expect(lastBoardingButtons).toBeGreaterThan(0);
    expect(firstAd).toBeGreaterThan(lastBoardingButtons);
    expect(html).toContain('data-ad-placement="station"');
    expect(html).toContain('data-ad-placement="station_sponsored"');
  });

  it("the owner and analysts never get an ad slot or the Sponsored heading", async () => {
    for (const who of ["owner", "analyst"] as const) {
      const html = await render(who);
      expect(html, who).not.toContain("data-ad-placement");
      expect(html, who).not.toContain(">Sponsored<");
      expect(html, who).toContain("data-boarding=");
    }
  });

  it("renders a one-line 13px muted subtitle under station name", async () => {
    const pageEl = await StationPage({
      params: Promise.resolve({ slug: "outram-park" }),
    });

    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <AnalyticsProvider locale="en" userType="visitor" experiments={{}}>
          {pageEl}
        </AnalyticsProvider>
      </I18nProvider>
    );

    // Station name
    expect(html).toContain("Outram Park");
    // 13px muted subtitle
    expect(html).toContain("text-[13px] text-muted");
    expect(html).toContain("Next trains towards each terminal · tap “I boarded” when you get on");
  });

  it("renders the subtitle in Traditional Chinese when in zh-Hant", async () => {
    currentHeaders.set("x-mrt-locale", "zh-Hant");
    const pageEl = await StationPage({
      params: Promise.resolve({ slug: "outram-park" }),
    });

    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-Hant">
        <AnalyticsProvider locale="zh-Hant" userType="visitor" experiments={{}}>
          {pageEl}
        </AnalyticsProvider>
      </I18nProvider>
    );

    expect(html).toContain("text-[13px] text-muted");
    expect(html).toContain("往各終點站的下一班車 · 上車時點擊「我上車了」");
  });

  it("Outram Park page collapses NE line card by default behind tap-to-expand button", async () => {
    // Pin the clock inside service hours (10:00 SGT); after 00:30 the board shows "Not running now".
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-18T02:00:00Z"));
    const pageEl = await StationPage({
      params: Promise.resolve({ slug: "outram-park" }),
    });

    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <AnalyticsProvider locale="en" userType="visitor" experiments={{}}>
          {pageEl}
        </AnalyticsProvider>
      </I18nProvider>
    );

    // North East Line header row is collapsed by default
    expect(html).toContain("North East Line · tap to expand");
    // Exactly one docked boarding bar per station page with "Screen" button
    expect(html.match(/data-boarding=/g)).toHaveLength(1);
    expect(html.match(/data-boarding-dock/g)).toHaveLength(1);
    expect(html).toContain("Screen");
    vi.useRealTimers();
  });
});
