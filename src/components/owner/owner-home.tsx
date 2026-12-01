"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Step } from "@/lib/journey/steps";
import type { Leg } from "@/lib/journey/plan";
import {
  JOURNEY_CHOICE_COOKIE,
  MANUAL_CHOICE_TTL_MS,
  TRIP_DISMISSED_COOKIE,
  autoJourneyKey,
  journeyEnds,
  placeKind,
  resolveTrip,
  serializeJourneyChoice,
  type CommuteView,
  type JourneyChoice,
  type NextStep,
  type TapKind,
} from "@/lib/journey/commute";
import { clock, clockSeconds } from "@/lib/format";
import { getDirection, getPlatform, stationForCode, type LineCode } from "@/lib/network";
import { MINUTE, nowMs } from "@/lib/time";
import { randomId } from "@/lib/analytics/client";
import { UNDO_MS, minutesBack } from "@/lib/sightings/client";
import { formatToastSeconds, trackTripTap } from "@/lib/journey/trip-helpers";
import { journeyLines } from "@/lib/disruptions";
import type { DictKey } from "@/lib/i18n";
import { useAnalytics } from "../analytics/analytics-provider";
import { useI18n } from "../i18n";
import { QuickEntry } from "../board/quick-entry";
import { Planner } from "../plan/planner";
import { VersionFooter } from "../version-footer";
import { PlatformPicker, type PlatformChoice } from "../boarding/platform-picker";
import { useTapQueue } from "../boarding/tap-queue";
import { CommutePanel } from "./commute-panel";
import { TripTimeline, kindLabel, type TimelineItem } from "./trip-timeline";

type Journey = { key: string; name: string; fromPlace: string | null; toPlace?: string | null; legs: Leg[]; sheltered: boolean };
export type Logged = TimelineItem & { journeyKey?: string | null; clientId?: string };
type Toast = { clientId: string; id: number | null; at: number; kind: TapKind; text: string; until: number; queued?: boolean };

const POLL_MS = 60_000;
/** "Wrong time?" in the toast moves the tap back this many minutes (shown as clock times). */
const FIX_MINUTES = [1, 2, 5] as const;

/** Dict key for a tap: the desk reads "Left desk" when leaving, "At my desk" when arriving. */
export function tapLabelKey(kind: TapKind, role: NextStep["role"] | "any" = "any"): DictKey {
  if (kind === "board") return "boarding.boarded";
  if (kind === "alight") return "boarding.gotOff";
  if (kind === "desk" && role === "start") return "step.desk.start";
  if (kind === "desk" && role === "end") return "step.desk.end";
  return kindLabel(kind) as DictKey;
}

export function OwnerHome({
  journeys,
  initialKey,
  initialChoice,
  initialView,
  initialDismissedAt = null,
  today,
  stations,
  remindersAvailable,
  defaultTime,
}: {
  journeys: Journey[];
  initialKey?: string;
  initialChoice: JourneyChoice | null;
  initialView: CommuteView | null;
  /** The trip whose "Arrived ~10:25?" was dismissed (its last tap), from the cookie. */
  initialDismissedAt?: number | null;
  today: Logged[];
  stations: { slug: string; name: string }[];
  remindersAvailable: boolean;
  defaultTime: string;
}) {
  const { t, locale, href } = useI18n();
  const { track } = useAnalytics();
  const viewedAt = useRef<number | null>(null);
  useEffect(() => {
    viewedAt.current ??= Date.now();
  }, []);
  const [key, setKey] = useState(initialKey ?? journeys[0]?.key ?? "");
  const manual = useRef<JourneyChoice | null>(initialChoice);
  const [logged, setLogged] = useState<Logged[]>(today);
  const [toast, setToast] = useState<Toast | null>(null);
  const [view, setView] = useState<CommuteView | null>(initialView);
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => initialView?.generatedAt ?? 0);
  const [refresh, setRefresh] = useState(0);
  const [override, setOverride] = useState<PlatformChoice | null>(null);
  /** "Arrived ~10:25?" dismissed for the trip whose last tap was at this time (also a cookie). */
  const [dismissedAt, setDismissedAt] = useState<number | null>(initialDismissedAt);
  const journey = journeys.find((j) => j.key === key);
  const mine = useMemo(() => logged.filter((e) => !e.journeyKey || e.journeyKey === key).sort((a, b) => a.at - b.at), [logged, key]);
  const shownView = view && view.journeyKey === key ? view : null;

  // The one resolver for "where am I / what's next" (button, card request, platform defaults).
  // Minute-granular so the request key stays stable.
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const serverFinishedAt = shownView?.progress.state === "finished" ? (shownView.progress.arrivedAt ?? null) : null;
  const trip = useMemo(
    () => (journey && minute ? resolveTrip(journey, mine, minute, { dismissedAt, serverFinishedAt }) : null),
    [journey, mine, minute, dismissedAt, serverFinishedAt],
  );
  const steps: Step[] = trip?.steps ?? [];
  const nextIdx = trip?.stepIdx ?? 0;
  const progress = trip?.progress ?? initialView?.progress ?? { state: "idle" as const, fromLeg: 0, startAt: 0 };
  // Moving / finished: planned from the tap times (startAt), not from now.
  const tapStart = progress.state === "on_board" || progress.state === "between" || progress.state === "finished" ? progress.startAt : 0;
  const requestKey = `${key}|${progress.fromLeg}|${progress.state}|${tapStart}`;
  const servedKey = useRef(
    initialView
      ? `${initialView.journeyKey}|${initialView.progress.fromLeg}|${initialView.progress.state}|${["on_board", "between", "finished"].includes(initialView.progress.state) ? initialView.progress.startAt : 0}`
      : "",
  );

  const queue = useTapQueue(useCallback(() => setRefresh((n) => n + 1), []));

  // Clock + time-of-day journey switch (a manual pick holds for 2 h).
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    const auto = setInterval(() => {
      const k = autoJourneyKey(journeys, Date.now(), manual.current);
      if (k) setKey(k);
    }, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      clearInterval(auto);
    };
  }, [journeys]);

  // Recompute on journey/progress change, after taps, edits and readings, and every minute.
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const [, fromLeg, state] = requestKey.split("|");
    const load = async () => {
      const q = new URLSearchParams({ journey: key, fromLeg, state });
      if (tapStart) q.set("startAt", String(tapStart));
      try {
        const res = await fetch(`/api/commute?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as CommuteView;
        if (stopped) return;
        setView(body);
        setStaleAt(null);
      } catch {
        if (!stopped) setStaleAt(Date.now());
      }
    };
    // The server already rendered this exact view: skip the duplicate first fetch.
    const skipFirst = refresh === 0 && servedKey.current === requestKey;
    servedKey.current = "";
    const first = skipFirst ? null : setTimeout(() => void load(), 0);
    const poll = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (first) clearTimeout(first);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, requestKey, tapStart, refresh]);

  // Once the first "leave by" passes, roll the list forward.
  const firstLeave = view?.rows[0]?.leaveAt ?? 0;
  const rolled = useRef(0);
  useEffect(() => {
    if (firstLeave && now > firstLeave + 15_000 && rolled.current !== firstLeave) {
      rolled.current = firstLeave;
      const id = setTimeout(() => setRefresh((n) => n + 1), 0);
      return () => clearTimeout(id);
    }
  }, [now, firstLeave]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), Math.max(0, toast.until - Date.now()));
    return () => clearTimeout(timer);
  }, [toast]);

  const choose = useCallback((k: string) => {
    const choice = { key: k, at: Date.now() };
    manual.current = choice;
    document.cookie = `${JOURNEY_CHOICE_COOKIE}=${serializeJourneyChoice(choice)}; max-age=${MANUAL_CHOICE_TTL_MS / 1000}; path=/; samesite=lax`;
    setKey(k);
  }, []);

  /** Today's taps from the server (ids for the timeline), then everything recomputes. */
  const reload = useCallback(async () => {
    const res = await fetch("/api/trip-events", { cache: "no-store" }).catch(() => null);
    if (res?.ok) {
      const body = (await res.json()) as { events: Logged[] };
      setLogged(body.events);
    }
    setRefresh((n) => n + 1);
  }, []);

  // The platform the next ride tap is for: the owner's pick, else the journey's next step.
  const stepPlatform = steps.slice(nextIdx).find((s) => (s.kind === "at_platform" || s.kind === "board" || s.kind === "alight") && s.station && s.direction);
  const fromStep: PlatformChoice | null = stepPlatform ? { station: stepPlatform.station!, direction: stepPlatform.direction! } : null;
  const selected: PlatformChoice | null = override ?? fromStep;

  const startKind = placeKind(journey?.fromPlace);
  const endKind = placeKind(journey?.toPlace);
  const next = trip?.next ?? null;
  const primary: TapKind | null = next?.kind ?? null;
  const finishedAt = progress.state === "finished" ? (progress.arrivedAt ?? progress.startAt) : null;
  const roleOf = (kind: TapKind): NextStep["role"] => (kind === startKind ? "start" : kind === endKind ? "end" : "step");
  const label = (kind: TapKind, role: NextStep["role"] = roleOf(kind)) => t(tapLabelKey(kind, role));
  /** Dismiss "Arrived ~10:25?": the next step becomes the journey's first (kept for today in a cookie). */
  const dismiss = () => {
    const last = trip?.lastTapAt;
    if (last == null) return;
    document.cookie = `${TRIP_DISMISSED_COOKIE}=${Math.round(last)}; max-age=${24 * 3600}; path=/; samesite=lax`;
    setDismissedAt(last);
  };

  async function log(kind: TapKind, opts: { at?: number; timeSource?: "now" | "chosen" } = {}) {
    const tapped = nowMs();
    const at = opts.at ?? tapped;
    const timeSource = opts.timeSource ?? "now";
    // At the tap, before the network (underground the save is queued; the event still counts).
    trackTripTap(track, kind, { userType: "owner", viewedAt: viewedAt.current, at: tapped, surface: "home" });
    const usesPlatform = kind === "at_platform" || kind === "board" || kind === "alight";
    const step: Step | undefined = steps.slice(nextIdx).find((s) => s.kind === kind) ?? steps.find((s) => s.kind === kind);
    const platform = usesPlatform && selected ? getPlatform(selected.station) : step?.station ? getPlatform(step.station) : undefined;
    const direction = usesPlatform && selected ? selected.direction : step?.direction;
    const clientId = randomId();
    // Progress (and so the departures request) updates from this immediately.
    setLogged((l) => [...l, { id: -Date.now(), kind, at, station: platform?.code ?? null, line: platform?.line ?? null, direction: direction ?? null, journeyKey: key, clientId }]);
    setNow(tapped);
    setOverride(null);
    track("log_trip_event", { kind, ...(platform ? { station: platform.code, line: platform.line as LineCode } : {}) });
    if ((kind === "board" || kind === "alight") && platform && direction)
      track(kind === "board" ? "boarded_logged" : "alighted_logged", {
        station: platform.code,
        line: platform.line,
        direction,
        minutes_back: minutesBack(at, tapped),
        user_type: "owner",
        status: "approved",
      });
    const body = {
      clientId,
      kind,
      at: new Date(at).toISOString(),
      ...(platform ? { station: platform.code, line: platform.line } : {}),
      ...(direction ? { direction } : {}),
      journeyKey: key,
      timeSource,
    };
    const res = await fetch("/api/trip-events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res) {
      // No signal (underground): keep it on the phone with its own time; sent when back online.
      queue.enqueue("/api/trip-events", body);
      setToast({ clientId, id: null, at, kind, text: t("queue.saved", { time: clockSeconds(at) }), until: tapped + UNDO_MS, queued: true });
      return;
    }
    const saved = res.ok ? ((await res.json().catch(() => null)) as { id?: number | null } | null) : null;
    const toastText = formatToastSeconds(kind, at, t);
    setToast({ clientId, id: saved?.id ?? null, at, kind, text: toastText, until: tapped + UNDO_MS });
    await reload();
  }

  async function undo() {
    track("tap_undo", {});
    if (!toast) return;
    const id = toast.clientId;
    setToast(null);
    setLogged((l) => l.filter((e) => e.clientId !== id));
    await fetch(`/api/trip-events?clientId=${id}`, { method: "DELETE" }).catch(() => null);
    await reload();
  }

  /** "Wrong time?": move the tap back (the timeline edit; an edited boarding isn't scored). */
  async function fixTime(minutes: number) {
    track("tap_correction", { minutes: (-minutes) as -1 | -2 | -5 });
    if (!toast?.id) return;
    const at = toast.at - minutes * MINUTE;
    setToast({ ...toast, at, text: formatToastSeconds(toast.kind, at, t) });
    await fetch("/api/trip-events", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: toast.id, at: new Date(at).toISOString() }) }).catch(() => null);
    await reload();
  }

  const readingStep = steps.slice(nextIdx).find((s) => s.kind === "at_platform" || s.kind === "board") ?? steps.find((s) => s.kind === "at_platform");
  const entryPlatform = readingStep?.station ? getPlatform(readingStep.station) : undefined;
  const entryDirection = entryPlatform && readingStep?.direction ? getDirection(entryPlatform.line, readingStep.direction) : undefined;
  const entry = entryPlatform && entryDirection ? { station: entryPlatform.code, line: entryPlatform.line, direction: entryDirection.key, board: entryDirection.board } : null;
  const ends = journey ? journeyEnds(journey.legs) : undefined;
  const others: TapKind[] = (["board", "alight", ...(startKind !== "arrived" ? [startKind] : []), "at_platform", "tap_out", endKind] as TapKind[]).filter((k) => k !== primary);
  const primaryStation = primary === "at_platform" || primary === "board" || primary === "alight" ? selected?.station : primary === "tap_out" ? next?.station : undefined;

  return (
    // Owner pages are masked in Clarity (no session recording of personal trips).
    <div className="space-y-5" data-clarity-mask="True">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">{t("owner.title")}</h1>
        <select className="field ml-auto w-auto text-[17px]" value={key} onChange={(e) => choose(e.target.value)} aria-label={t("owner.journeys")}>
          {journeys.map((j) => (
            <option key={j.key} value={j.key}>
              {j.name}
            </option>
          ))}
        </select>
      </div>

      {/*
        One big, journey-aware next-step button, first on the page. It sticks
        to the bottom of the screen above the consent sheet (--consent-h) and
        the safe area, so it is never hidden under them. Saves at the chosen
        time (Now by default) on the first tap.
      */}
      {primary && next && (
        <div className="next-step-dock sticky z-30 flex gap-2" data-next-step={primary} data-trip-state={progress.state}>
          <button type="button" onClick={() => void log(primary)} className="btn btn-primary min-h-16 flex-1 text-xl shadow-lg ring-4 ring-led/30">
            {finishedAt != null
              ? `${t("commute.state.finished", { time: clock(finishedAt) })} · ${t("commute.finished.log", { what: label(primary, next.role) })}`
              : t("owner.nextStep", {
                  step: label(primary, next.role) + (primaryStation ? ` · ${stationForCode(primaryStation)?.name[locale] ?? primaryStation}` : ""),
                })}
          </button>
          {finishedAt != null && (
            <button type="button" onClick={dismiss} className="btn btn-secondary min-h-16 shadow-lg">
              {t("commute.finished.dismiss")}
            </button>
          )}
        </div>
      )}
      {toast && (
        <div role="status" className="space-y-2 rounded-lg bg-go/10 px-3 py-2 text-[17px]">
          <div className="flex items-center justify-between gap-3">
            <span className={`flex-1 font-semibold ${toast.queued ? "text-warn" : "text-go"}`}>{toast.text}</span>
            {!toast.queued && (
              <button
                type="button"
                className="min-h-[44px] min-w-[44px] px-3 text-[15px] font-semibold text-led hover:text-led/80 active:scale-95 flex items-center justify-center"
                onClick={() => void undo()}
              >
                {t("owner.undo")}
              </button>
            )}
          </div>
          {toast.id != null && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/40 pt-2 text-[13px]">
              <span className="text-muted">{t("trip.action.wrongTime")}</span>
              <div className="flex items-center gap-2">
                {FIX_MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-line bg-panel-2 font-semibold text-[13px] tabular flex items-center justify-center active:scale-95"
                    onClick={() => void fixTime(m)}
                  >
                    {t("time.minus", { n: m })}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* "Arrived ~10:25?" is asked once, on the big button above; the card plans from now. */}
      <CommutePanel view={shownView} now={now} staleAt={staleAt} tripState={progress.state} />

      <section className="panel space-y-3 p-4" aria-label={t("owner.logTitle")}>
        {/* GPS never overrides the journey step (underground it is unreliable): only offered without one. */}
        <PlatformPicker key={selected ? `${selected.station}-${selected.direction}` : "none"} value={selected} onChange={setOverride} surface="home" geo={!fromStep} />
        <p className="text-[13px] text-muted">{t("owner.otherSteps")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {others.map((k) => (
            <button key={k} type="button" onClick={() => void log(k)} className="btn btn-secondary min-h-12 text-[15px]">
              {label(k)}
            </button>
          ))}
        </div>
        {queue.waiting > 0 && <p className="text-[13px] text-warn">{t("queue.waiting", { n: queue.waiting })}</p>}
      </section>

      <details className="panel p-4" open={mine.length > 0}>
        <summary className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center text-[17px] font-semibold">{t("timeline.title", { n: logged.length })}</summary>
        <div className="mt-3">
          <TripTimeline events={logged} onChanged={() => void reload()} />
        </div>
        <Link href={href("/me/stats")} className="mt-2 inline-flex min-h-[44px] min-w-[44px] items-center text-[15px] text-accent underline">
          {t("stats.link")}
        </Link>
      </details>

      <VersionFooter />
      <section>
        <h2 className="mb-2 text-[17px] font-semibold">{t("owner.reading")}</h2>
        {entry && <p className="text-[15px] text-muted">{stationForCode(entry.station)?.name[locale]} · {entry.station}</p>}
        {entry ? (
          <QuickEntry
            key={`${entry.station}-${entry.direction}`}
            station={entry.station}
            line={entry.line}
            direction={entry.direction}
            destination={entry.board[locale]}
            onSaved={() => setRefresh((n) => n + 1)}
            onUndone={() => setRefresh((n) => n + 1)}
          />
        ) : null}
        <Link href={href("/add")} className="mt-2 inline-flex min-h-[44px] min-w-[44px] items-center text-[15px] text-accent underline">
          {t("owner.otherStation")}
        </Link>
      </section>
      <section>
        <h2 className="mb-2 text-[17px] font-semibold">{t("plan.title")}</h2>
        <Planner
          key={key}
          stations={stations}
          journeys={journeys.map((j) => ({ key: j.key, name: j.name, sheltered: j.sheltered, lines: journeyLines(j.legs) }))}
          defaultJourney={key}
          defaultFrom={ends?.from}
          defaultTo={ends?.to}
          defaultWalkFrom={ends?.walkFrom}
          defaultWalkTo={ends?.walkTo}
          defaultTime={defaultTime}
          remindersAvailable={remindersAvailable}
          checkDisruptions
        />
      </section>
    </div>
  );
}
