"use client";
import { useEffect, useRef, useState } from "react";
import { LogIn, LogOut, Sparkles } from "lucide-react";
import {
  MAX_BACKDATE_MIN,
  PUBLIC_MAX_BACKDATE_MIN,
  UNDO_MS,
  buildSightingPost,
  minutesBack,
  postSighting,
  undoSighting,
  type SightingKindInput,
  type SightingResult,
} from "@/lib/sightings/client";
import { LINES, type LineCode } from "@/lib/network";
import { clock, clockSeconds } from "@/lib/format";
import { MINUTE, nowMs } from "@/lib/time";
import { useAnalytics } from "../analytics/analytics-provider";
import { addBreadcrumb } from "@/lib/analytics/health";
import { trackTripTap } from "@/lib/journey/trip-helpers";
import { useI18n } from "../i18n";
import { QuickEntry } from "../board/quick-entry";
import { useTapQueue } from "./tap-queue";

type Saved = { what: SightingKindInput; at: number; id: number | null; clientId: string | null; pending: boolean; until: number };
type Status = { kind: "idle" | "busy" | "limit" | "error" | "undone" } | ({ kind: "saved" } & Saved) | { kind: "queued"; at: number };

/** Minutes the "Wrong time?" chips move a saved tap back. */
const FIX_MINUTES = [1, 2, 5] as const;

type BoardingTrack = ReturnType<typeof useAnalytics>["track"];

/** Posts a boarding/alighting sighting and tracks `boarded_logged` / `alighted_logged`. */
export async function sendBoardingSighting(
  input: {
    station: string;
    line: LineCode;
    direction: string;
    kind: SightingKindInput;
    at: number;
    tapped: number;
    timeSource: "now" | "chosen";
    owner: boolean;
    deviceId: string | null;
  },
  deps: {
    track: BoardingTrack;
    queue?: (url: string, body: unknown, headers?: Record<string, string>) => void;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
  },
): Promise<SightingResult> {
  const { station, line, direction, kind, at, tapped, timeSource, owner, deviceId } = input;
  const result = await postSighting(buildSightingPost({ station, direction, kind, at, timeSource }), {
    fetch: deps.fetch,
    deviceId,
    queue: deps.queue
      ? (url, body) => deps.queue!(url, body, deviceId ? { "x-device-id": deviceId } : undefined)
      : undefined,
  });
  const event = kind === "boarded" ? "boarded_logged" : "alighted_logged";
  const base = {
    station,
    line,
    direction,
    minutes_back: minutesBack(at, tapped),
    user_type: owner ? ("owner" as const) : ("visitor" as const),
  };
  if (result.kind === "limit") deps.track(event, { ...base, status: "rate_limited" });
  else if (result.kind === "approved" || result.kind === "pending") deps.track(event, { ...base, status: result.kind });
  return result;
}

/**
 * "I boarded" / "Got off" for one platform direction. One tap saves at once
 * at Date.now(); the toast shows the time with seconds ("Boarded 10:14:32")
 * and offers Undo and "Wrong time?" −1 / −2 / −5 min buttons for 10 s.
 * A boarding is a sighting of a real train: the boards along the line use it
 * at once. With no connection the tap is kept on the phone and sent later.
 */
export function BoardingButtons({
  station,
  line,
  direction,
  destination,
  onSaved,
  onUndone,
  onScreenSays,
  onReadingSaved,
  onReadingUndone,
  showScreenSays = false,
  surface = "station",
  variant = "inline",
  initialScreenOpen = false,
}: {
  /** For `trip_tap`: a station board (default) or the Log tab. */
  surface?: "station" | "log";
  /** "dock": sticky bottom thumb-zone bar; "inline": compact row (default). */
  variant?: "inline" | "dock";
  station: string;
  line: LineCode;
  direction: string;
  /** As the platform board shows it, e.g. "Pasir Ris". */
  destination: string;
  onSaved?: (s: { kind: SightingKindInput; at: number }) => void;
  onUndone?: () => void;
  onScreenSays?: () => void;
  onReadingSaved?: () => void;
  onReadingUndone?: () => void;
  showScreenSays?: boolean;
  initialScreenOpen?: boolean;
}) {
  const { t } = useI18n();
  const { track, deviceId, userType } = useAnalytics();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [screenOpen, setScreenOpen] = useState(initialScreenOpen);
  const owner = userType === "owner";
  const maxBack = owner ? MAX_BACKDATE_MIN : PUBLIC_MAX_BACKDATE_MIN;
  const queue = useTapQueue();
  const viewedAt = useRef<number | null>(null);
  useEffect(() => {
    viewedAt.current ??= Date.now();
  }, []);

  const savedUntil = status.kind === "saved" ? status.until : 0;
  useEffect(() => {
    if (!savedUntil) return;
    const id = setTimeout(() => setStatus((s) => (s.kind === "saved" ? { kind: "idle" } : s)), Math.max(0, savedUntil - Date.now()));
    return () => clearTimeout(id);
  }, [savedUntil]);

  async function save(kind: SightingKindInput, at: number, tapped: number, timeSource: "now" | "chosen") {
    setStatus({ kind: "busy" });
    const result = await sendBoardingSighting(
      { station, line, direction, kind, at, tapped, timeSource, owner, deviceId: deviceId() },
      { track, queue: queue.enqueue },
    );
    if (result.kind === "limit") return setStatus({ kind: "limit" });
    if (result.kind === "error") return setStatus({ kind: "error" });
    if (result.kind === "queued") return setStatus({ kind: "queued", at });
    setStatus({ kind: "saved", what: kind, at, id: result.id, clientId: result.clientId, pending: result.kind === "pending", until: tapped + UNDO_MS });
    onSaved?.({ kind, at });
  }

  async function log(kind: SightingKindInput) {
    addBreadcrumb(`tap:${kind}`);
    const tapped = nowMs();
    // At the tap, before the network: a queued (underground) or failed save still counts.
    trackTripTap(track, kind, { userType, viewedAt: viewedAt.current, at: tapped, surface });
    await save(kind, tapped, tapped, "now");
  }

  async function undo() {
    if (status.kind !== "saved") return;
    track("tap_undo", {});
    const ref = { id: status.id, clientId: status.clientId };
    setStatus({ kind: "undone" });
    await undoSighting(ref, { deviceId: deviceId() });
    onUndone?.();
  }

  /** "Wrong time?": take the tap back and save it again a few minutes earlier. */
  async function fixTime(minutes: number) {
    if (status.kind !== "saved") return;
    track("tap_correction", { minutes: (-minutes) as -1 | -2 | -5 });
    const { what, at, id, clientId } = status;
    setStatus({ kind: "busy" });
    await undoSighting({ id, clientId }, { deviceId: deviceId() });
    const tapped = nowMs();
    await save(what, Math.max(tapped - maxBack * MINUTE, at - minutes * MINUTE), tapped, "chosen");
  }

  const isDock = variant === "dock";
  const hasThreeButtons = showScreenSays || Boolean(onScreenSays);
  const lineColor = LINES[line]?.color;
  const handleScreenClick = onScreenSays ?? (() => setScreenOpen((open) => !open));
  const secondaryClass = isDock
    ? "btn btn-secondary flex-1 min-h-[56px] px-2 py-2 text-[13px] sm:text-sm font-semibold rounded-xl flex items-center justify-center gap-1 whitespace-nowrap"
    : "btn btn-secondary min-h-[44px] h-11 py-1 px-2 text-xs sm:text-sm font-semibold rounded-xl flex items-center justify-center gap-1.5";
  const primaryClass = isDock
    ? "btn btn-primary flex-[2] min-h-[56px] px-3 py-2 text-[17px] font-bold rounded-xl flex items-center justify-center gap-1.5 whitespace-nowrap"
    : "btn btn-primary min-h-[44px] h-11 py-1 px-2 text-xs sm:text-sm font-semibold rounded-xl flex items-center justify-center gap-1.5";

  const statusBanner = (
    <>
      {status.kind === "saved" && (
        <div role="status" className="space-y-1.5 rounded-lg bg-go/10 px-3 py-2 text-[13px]">
          <div className="flex items-center justify-between gap-3">
            <span className="flex-1 text-[15px] font-semibold text-go">
              {status.pending
                ? t("boarding.savedPending", {
                    time: clockSeconds(status.at),
                    what: t(status.what === "boarded" ? "boarding.boarded" : "boarding.gotOff"),
                  })
                : t(status.what === "boarded" ? "trip.logged.board" : "trip.logged.alight", {
                    time: clockSeconds(status.at),
                  })}
            </span>
            <button
              type="button"
              className="min-h-[44px] min-w-[44px] px-3 text-[15px] font-semibold text-led hover:text-led/80 active:scale-95 flex items-center justify-center"
              onClick={() => void undo()}
            >
              {t("entry.undo")}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/40 pt-1.5 text-[13px]">
            <span className="text-muted">{t("trip.action.wrongTime")}</span>
            <div className="flex items-center gap-2">
              {FIX_MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="min-h-[44px] min-w-[44px] px-2.5 py-1 rounded-lg border border-line bg-panel-2 font-semibold text-[13px] tabular flex items-center justify-center active:scale-95"
                  onClick={() => void fixTime(m)}
                >
                  {t("time.minus", { n: m })}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {status.kind === "queued" && <p className="text-[13px] text-warn">{t("queue.saved", { time: clock(status.at) })}</p>}
      {status.kind === "undone" && <p className="text-[13px] text-muted">{t("entry.undone")}</p>}
      {status.kind === "limit" && <p className="text-[13px] text-warn">{t("reading.limit")}</p>}
      {status.kind === "error" && <p className="text-[13px] text-bad">{t("reading.error")}</p>}
    </>
  );

  const buttonsRow = (
    <div className={isDock ? "flex items-stretch gap-2" : `grid gap-2 ${hasThreeButtons ? "grid-cols-3" : "grid-cols-2"}`}>
      <button
        type="button"
        className={primaryClass}
        disabled={status.kind === "busy"}
        onClick={() => void log("boarded")}
      >
        <LogIn size={isDock ? 18 : 15} aria-hidden className="shrink-0" />
        <span>{t("boarding.boarded")}</span>
      </button>
      <button
        type="button"
        className={secondaryClass}
        disabled={status.kind === "busy"}
        onClick={() => void log("alighted")}
      >
        <LogOut size={15} aria-hidden className="shrink-0" />
        <span>{t("boarding.gotOff")}</span>
      </button>
      {hasThreeButtons && (
        <button
          type="button"
          onClick={handleScreenClick}
          aria-label={t("trip.action.screenSays")}
          aria-expanded={isDock && !onScreenSays ? screenOpen : undefined}
          className={secondaryClass}
        >
          <Sparkles size={15} aria-hidden className="shrink-0" />
          {isDock ? (
            <span>{t("boarding.screenShort")}</span>
          ) : (
            <>
              <span className="hidden sm:inline truncate">{t("trip.action.screenSays")}</span>
              <span className="sm:hidden whitespace-nowrap">{t("boarding.screenShort")}</span>
            </>
          )}
        </button>
      )}
    </div>
  );

  if (isDock) {
    return (
      <div
        role="region"
        aria-label={t("boarding.dockLabel")}
        data-boarding-dock
        data-boarding={`${station}:${direction}`}
        className="sticky bottom-0 z-30 -mx-4 space-y-2 border-t border-line bg-bg px-4 py-2.5 landscape:py-1.5"
      >
        {screenOpen && hasThreeButtons && !onScreenSays && (
          <div
            data-boarding-screen-panel
            className="max-h-[60dvh] space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-3"
          >
            <QuickEntry
              station={station}
              line={line}
              direction={direction}
              destination={destination}
              startOpen={true}
              onSaved={() => {
                setScreenOpen(false);
                onReadingSaved?.();
              }}
              onUndone={() => onReadingUndone?.()}
            />
            <button
              type="button"
              onClick={() => setScreenOpen(false)}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center px-3 text-[15px] text-muted hover:text-ink active:scale-95"
            >
              {t("common.cancel")}
            </button>
          </div>
        )}
        {status.kind !== "idle" && status.kind !== "busy" && statusBanner}
        <div className="flex min-w-0 items-center gap-2 text-[13px] leading-snug">
          <span
            className="chip shrink-0 px-2 py-0.5 text-[13px] font-semibold text-white"
            style={lineColor ? { background: lineColor } : undefined}
          >
            {station}
          </span>
          <span className="min-w-0 truncate text-muted">
            {t("board.towards")} <span className="font-semibold text-ink">{destination}</span>
          </span>
        </div>
        {buttonsRow}
      </div>
    );
  }

  return (
    <div className="mt-2" data-boarding={`${station}:${direction}`}>
      <span className="sr-only">{destination}</span>
      {buttonsRow}
      {status.kind !== "idle" && status.kind !== "busy" && <div className="mt-2">{statusBanner}</div>}
    </div>
  );
}
