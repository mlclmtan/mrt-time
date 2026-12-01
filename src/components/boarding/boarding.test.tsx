import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardingButtons, sendBoardingSighting } from "./boarding-buttons";
import { TripTimeline } from "../owner/trip-timeline";
import { AddReading } from "../add-reading";
import { trackTripTap } from "@/lib/journey/trip-helpers";
import { buildSightingPost, minutesBack, postSighting, resolveTime } from "@/lib/sightings/client";
import { MINUTE, sgtClock, sgtInstant } from "@/lib/time";

const JARGON = /headway|anchor|observation|sighting|propagat|\bkind\b|source|status|TO_EAST|TO_WEST/i;
const visibleText = (html: string) => html.replace(/<[^>]+>/g, " ");

describe("I boarded / Got off", () => {
  it("shows the two big buttons directly with no time chips before the tap", () => {
    const html = renderToStaticMarkup(<BoardingButtons station="EW17" line="EWL" direction="TO_EAST" destination="Pasir Ris" />);
    const text = visibleText(html);
    for (const s of ["I boarded", "Got off", "Pasir Ris"]) expect(text).toContain(s);
    // Time chips are removed before tap (problem 6)
    expect(text).not.toContain("Now");
    expect(text).not.toContain("Other time");
    expect(text).not.toMatch(JARGON);
  });

  it("renders dock variant with >= 56px buttons, Line 1 chip + Towards, and QuickEntry panel above buttons when open", () => {
    const html = renderToStaticMarkup(
      <BoardingButtons
        variant="dock"
        surface="station"
        station="TE17"
        line="TEL"
        direction="TO_NORTH"
        destination="Woodlands North"
        showScreenSays={true}
      />,
    );
    expect(html).toContain("data-boarding-dock");
    expect(html).toContain('data-boarding="TE17:TO_NORTH"');
    expect(html).toContain('aria-label="Boarding actions"');
    expect(html).toContain("sticky bottom-0 z-30 -mx-4");
    expect(html).toContain("bg-bg");
    expect(html).toContain("border-t");
    // Line 1: line chip + Towards <terminal>
    expect(html).toContain("text-[13px]");
    expect(html).toContain("truncate");
    expect(html).toContain("TE17");
    expect(html).toContain("Towards");
    expect(html).toContain("Woodlands North");
    // Line 2: primary flex-[2] 17px bold >=56px + secondary >=56px
    expect(html).toContain("flex-[2]");
    expect(html).toContain("text-[17px] font-bold");
    expect(html.match(/min-h-\[56px\]/g)).toHaveLength(3);
    expect(html).toContain("I boarded");
    expect(html).toContain("Got off");
    expect(html).toContain("Screen");
    expect(visibleText(html)).not.toMatch(/headway|anchor|observation|TO_NORTH/i);

    const openHtml = renderToStaticMarkup(
      <BoardingButtons
        variant="dock"
        surface="station"
        station="TE17"
        line="TEL"
        direction="TO_NORTH"
        destination="Woodlands North"
        showScreenSays={true}
        initialScreenOpen={true}
      />,
    );
    expect(openHtml).toContain("data-boarding-screen-panel");
    expect(openHtml).toContain("max-h-[60dvh]");
    expect(openHtml).toContain("overflow-y-auto");
    expect(openHtml).toContain("Screen says:");
    expect(openHtml).toContain("Cancel");
    // Screen panel renders inside dock ABOVE Line 1 + Line 2 buttons
    expect(openHtml.indexOf("data-boarding-screen-panel")).toBeLessThan(openHtml.indexOf("I boarded"));
  });

  it("tapping I boarded in the dock fires trip_tap and posts the sighting for the SELECTED direction", async () => {
    const now = sgtInstant("2026-11-10", "10:20");
    const events: Array<{ name: string; props: unknown }> = [];
    const track = ((name: string, props: unknown) => {
      events.push({ name, props });
    }) as Parameters<typeof trackTripTap>[0];
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, status: "approved", id: 42, clientId: null }), { status: 201 }),
    );

    trackTripTap(track, "boarded", { userType: "visitor", viewedAt: now - 5_000, at: now, surface: "station" });
    const res = await sendBoardingSighting(
      {
        station: "TE17",
        line: "TEL",
        direction: "TO_NORTH",
        kind: "boarded",
        at: now,
        tapped: now,
        timeSource: "now",
        owner: false,
        deviceId: "device-1234",
      },
      { track: track as never, fetch: fetchMock },
    );

    expect(res).toEqual({ kind: "approved", id: 42, clientId: null });
    expect(events[0]).toEqual({
      name: "trip_tap",
      props: { step: "boarded", journey_type: "public", ms_since_view: 5_000, surface: "station" },
    });
    expect(events[1]).toEqual({
      name: "boarded_logged",
      props: { station: "TE17", line: "TEL", direction: "TO_NORTH", minutes_back: 0, user_type: "visitor", status: "approved" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sightings");
    expect(JSON.parse(String(init.body))).toEqual({
      station: "TE17",
      direction: "TO_NORTH",
      kind: "boarded",
      at: new Date(now).toISOString(),
      timeSource: "now",
    });
  });

  it("appears on /add as a sticky bottom dock once a direction is chosen", () => {
    const html = renderToStaticMarkup(<AddReading defaultStation="EW17" defaultDirection="TO_EAST" />);
    expect(html).toContain("data-boarding-dock");
    expect(html).toContain('data-boarding="EW17:TO_EAST"');
    expect(html).toContain("min-h-[56px]");
    expect(html).toContain("Towards");
    expect(html).toContain("Pasir Ris");
    expect(html).toContain("I boarded");
    expect(html).toContain("Got off");
    expect(visibleText(html)).not.toMatch(/headway|anchor|observation|TO_EAST/i);
  });

  it("the timeline lists taps with minutes between them, in plain words", () => {
    const at = (c: string) => sgtInstant("2026-11-10", c);
    const events = [
      { id: 1, kind: "board", at: at("10:14"), station: "EW17", line: "EWL", direction: "TO_EAST" },
      { id: 2, kind: "alight", at: at("10:17"), station: "EW16", line: "EWL", direction: "TO_EAST" },
      { id: 3, kind: "board", at: at("10:17"), station: "TE17", line: "TEL", direction: "TO_BAYSHORE" },
    ];
    const text = visibleText(renderToStaticMarkup(<TripTimeline events={events} onChanged={() => {}} />));
    for (const s of ["10:14", "Tiong Bahru", "Outram Park", "Boarded", "Got off", "on the train 3 min", "changed trains in 0 min", "Add a step I missed"]) expect(text).toContain(s);
    expect(text).not.toMatch(JARGON);
  });
});

describe("time chips", () => {
  const now = sgtInstant("2026-11-10", "10:20");
  it("Now · −1 · −2 · −5 min", () => {
    expect(resolveTime({ kind: "ago", minutes: 0 }, now)).toBe(now);
    expect(resolveTime({ kind: "ago", minutes: 5 }, now)).toBe(now - 5 * MINUTE);
    expect(minutesBack(now - 2 * MINUTE, now)).toBe(2);
  });
  it("a picked time is today, or yesterday when later than now; never more than 12 h back", () => {
    expect(sgtClock(resolveTime({ kind: "pick", clock: "10:14" }, now))).toBe("10:14");
    const lateNight = sgtInstant("2026-11-10", "00:30");
    expect(resolveTime({ kind: "pick", clock: "23:50" }, lateNight)).toBe(sgtInstant("2026-11-09", "23:50"));
    expect(resolveTime({ kind: "pick", clock: "21:00" }, now)).toBe(now - 12 * 60 * MINUTE);
  });
  it("posts exactly { station, direction, kind, at }", async () => {
    const body = buildSightingPost({ station: "EW17", direction: "TO_EAST", kind: "boarded", at: now });
    expect(Object.keys(body).sort()).toEqual(["at", "direction", "kind", "station"]);
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: "approved", id: 7, clientId: null }), { status: 201 }));
    expect(await postSighting(body, { fetch, deviceId: "device-1234" })).toEqual({ kind: "approved", id: 7, clientId: null });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["x-device-id"]).toBe("device-1234");
    const limited = vi.fn(async () => new Response("{}", { status: 429 }));
    expect(await postSighting(body, { fetch: limited })).toEqual({ kind: "limit" });
  });
});
