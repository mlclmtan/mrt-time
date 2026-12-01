"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, RefreshCw, Users } from "lucide-react";
import type { Board, BoardDirection, BoardPlatform } from "@/lib/server/board";
import type { CrowdLevel, LineAlerts } from "@/lib/server/lta";
import type { Observation } from "@/lib/predict/types";
import { directionView, lastSeenAt, withLocalReading, type DirectionView } from "@/lib/predict/board-view";
import { myReadingFor, myReadings } from "@/lib/readings/entry";
import { BUS_APP_URL } from "@/lib/disruptions";
import { clock } from "@/lib/format";
import { nowMs } from "@/lib/time";
import type { LineCode } from "@/lib/network/data";
import { orderStationPlatforms, recordStationUse, type StationUsageKind } from "@/lib/stations/usage";
import { useAnalytics } from "../analytics/analytics-provider";
import { useI18n } from "../i18n";
import { getSnapshot, saveSnapshot, ageLabel } from "@/lib/snapshot-cache";
import { boardUrl, needsFirstBoardFetch } from "@/lib/board-fetch";
import { DirectionTimes } from "./direction-times";
import { SeenToday } from "./seen-today";
import { BoardingButtons } from "../boarding/boarding-buttons";

type Payload = { board: Board | null; alerts: LineAlerts | null; crowd: Record<string, CrowdLevel> | null };
export type SelectedDirection = { code: string; key: string };
const POLL_MS = 30_000;
/** Away at least this long before coming back counts as a `refresh` (resume). */
const RESUME_AFTER_MS = 60_000;

export function isPlatformDefaultCollapsed(slug: string, platform: Pick<BoardPlatform, "line">): boolean {
  return slug === "outram-park" && platform.line === "NEL";
}

/** Shared view computation used by both DirectionRow and the docked action bar. */
export function computeDirectionView(
  platform: Pick<BoardPlatform, "code" | "line">,
  direction: Pick<BoardDirection, "key" | "prediction" | "seenToday">,
  now: number,
  mine: Observation[] | Observation | null,
) {
  const own = Array.isArray(mine) ? myReadingFor(mine, platform.code, direction.key) : mine;
  const prediction = withLocalReading(direction.prediction, own, {
    line: platform.line,
    direction: direction.key,
    station: platform.code,
    now,
  });
  const view = directionView(prediction, now, platform.line, lastSeenAt(direction.seenToday, now));
  return { prediction, view };
}

/** Default direction: first direction of the first non-collapsed platform in orderStationPlatforms order. */
export function defaultDirectionSelection(platforms: BoardPlatform[], slug: string): SelectedDirection | null {
  const first = platforms.find((p) => !isPlatformDefaultCollapsed(slug, p) && p.directions.length > 0);
  return first ? { code: first.code, key: first.directions[0].key } : null;
}

/** Resolve active selection (honouring expanded state and falling back to default). */
export function resolveDirectionSelection(
  platforms: BoardPlatform[],
  slug: string,
  userSelected: SelectedDirection | null,
  expandedCodes: Record<string, boolean> = {},
): { platform: BoardPlatform; direction: BoardDirection } | null {
  const isExpanded = (p: BoardPlatform) => !isPlatformDefaultCollapsed(slug, p) || Boolean(expandedCodes[p.code]);
  if (userSelected) {
    for (const p of platforms) {
      if (p.code !== userSelected.code || !isExpanded(p)) continue;
      const d = p.directions.find((dir) => dir.key === userSelected.key);
      if (d) return { platform: p, direction: d };
    }
  }
  const fallback = defaultDirectionSelection(platforms, slug);
  if (!fallback) return null;
  const p = platforms.find((pl) => pl.code === fallback.code);
  const d = p?.directions.find((dir) => dir.key === fallback.key);
  return p && d ? { platform: p, direction: d } : null;
}

export function shouldShowBoardingDock(
  selected: { platform: BoardPlatform; direction: BoardDirection } | null,
  view: DirectionView | null,
): boolean {
  return Boolean(selected && view && view.state !== "closed");
}

export function handleDirectionRowKeyDown(
  e: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void },
  onSelect: () => void,
) {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    onSelect();
  }
}

export function handleVoteClick(e: { stopPropagation: () => void }, onVote: () => void) {
  e.stopPropagation();
  onVote();
}

export function LiveBoard({
  slug,
  initial,
  initialSelected = null,
}: {
  slug: string;
  initial: Payload;
  initialSelected?: SelectedDirection | null;
}) {
  const { t, locale } = useI18n();
  const [data, setData] = useState<Payload>(() =>
    initial.board ? initial : (getSnapshot<Payload>(`board:${slug}`)?.data ?? initial),
  );
  const [offlineAt, setOfflineAt] = useState<number | null>(null);
  const [snapshotSavedAt, setSnapshotSavedAt] = useState<number | null>(() =>
    initial.board ? Date.now() : (getSnapshot<Payload>(`board:${slug}`)?.savedAt ?? null),
  );
  const [revalidating, setRevalidating] = useState(false);
  const [now, setNow] = useState(() => initial.board?.now ?? 0);
  const [mine, setMine] = useState<Observation[]>([]);
  const [userSelected, setUserSelected] = useState<SelectedDirection | null>(initialSelected);
  const [expandedPlatforms, setExpandedPlatforms] = useState<Record<string, boolean>>({});
  const loadRef = useRef<(opts?: { fresh?: boolean }) => Promise<void>>(async () => {});
  const { track, userType } = useAnalytics();
  const owner = userType === "owner";
  const initialNow = useRef(initial.board?.now ?? null);
  const trackRef = useRef(track);
  useEffect(() => {
    trackRef.current = track;
  }, [track]);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    recordStationUse(slug, Date.now(), "view");
  }, [slug]);

  useEffect(() => {
    if (initial.board) {
      saveSnapshot(`board:${slug}`, initial);
    }
  }, [slug, initial]);

  useEffect(() => {
    let stopped = false;
    let hiddenAt: number | null = null;
    const load = async (opts: { fresh?: boolean } = {}) => {
      setRevalidating(true);
      try {
        const res = await fetch(boardUrl(slug, { owner, fresh: opts.fresh }), { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as Payload;
        if (stopped) return;
        setData(body);
        setOfflineAt(null);
        saveSnapshot(`board:${slug}`, body);
        setSnapshotSavedAt(Date.now());
      } catch {
        // Offline: render the last snapshot we saved.
        const snap = getSnapshot<Payload>(`board:${slug}`);
        if (snap && !stopped) {
          setData(snap.data);
          setOfflineAt(snap.savedAt);
          setSnapshotSavedAt(snap.savedAt);
        }
      } finally {
        if (!stopped) setRevalidating(false);
      }
    };
    loadRef.current = load;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const first = setTimeout(() => {
      setNow(Date.now());
      setMine(myReadings(Date.now()));
      // The server just rendered the visitors' board: no second request for the same answer.
      if (needsFirstBoardFetch(initialNow.current, Date.now(), owner)) void load();
    }, 0);
    const poll = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") {
        hiddenAt = Date.now();
        return;
      }
      // Back after a while = the rider checking the board again.
      if (hiddenAt !== null && Date.now() - hiddenAt >= RESUME_AFTER_MS) trackRef.current("refresh", { surface: "board", trigger: "resume" });
      hiddenAt = null;
      void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(tick);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug, owner]);

  // Saved: show exact times at once (own reading), then re-fetch (fresh, past every cache) for everyone's view.
  const refreshAfterSave = useCallback(
    (kind: StationUsageKind) => {
      recordStationUse(slug, Date.now(), kind);
      const at = nowMs();
      setNow(at);
      setMine(myReadings(at));
      void loadRef.current({ fresh: true });
    },
    [slug],
  );
  const onBoardingSaved = useCallback(() => refreshAfterSave("boarding"), [refreshAfterSave]);
  const onReadingSaved = useCallback(() => refreshAfterSave("reading"), [refreshAfterSave]);

  const refresh = useCallback(async () => {
    track("refresh", { surface: "board", trigger: "manual" });
    setRefreshing(true);
    setNow(nowMs());
    setMine(myReadings(nowMs()));
    await loadRef.current({ fresh: true });
    setRefreshing(false);
  }, [track]);

  const board = data.board;
  const orderedPlatforms = useMemo(() => {
    return orderStationPlatforms(board?.platforms ?? [], slug, now || board?.now);
  }, [board?.platforms, slug, now, board?.now]);

  const selectedEntry = useMemo(
    () => resolveDirectionSelection(orderedPlatforms, slug, userSelected, expandedPlatforms),
    [orderedPlatforms, slug, userSelected, expandedPlatforms],
  );

  if (!board) return <p className="text-[17px] text-muted">{t("board.loading")}</p>;
  const effectiveNow = now || board.now;
  const selectedView = selectedEntry
    ? computeDirectionView(selectedEntry.platform, selectedEntry.direction, effectiveNow, mine).view
    : null;
  const showDock = shouldShowBoardingDock(selectedEntry, selectedView);
  const lines = orderedPlatforms.map((p) => p.line);
  const alerts = data.alerts?.segments.filter((s) => lines.includes(s.line as BoardPlatform["line"])) ?? [];

  return (
    <section aria-label={t("board.title")} className="space-y-3">
      {revalidating && (
        <p className="text-[13px] font-medium text-muted animate-pulse">
          {t("snap.updating")}
        </p>
      )}
      {!revalidating && snapshotSavedAt && ageLabel(snapshotSavedAt, now, locale) && (
        <p role="status" className="rounded-lg bg-warn/15 px-3 py-2 text-[15px] text-warn">
          {ageLabel(snapshotSavedAt, now, locale)}
        </p>
      )}
      {offlineAt && !snapshotSavedAt && (
        <p role="status" className="rounded-lg bg-warn/15 px-3 py-2 text-[15px] text-warn">
          {t("board.offline", { time: clock(offlineAt) })}
        </p>
      )}
      {alerts.length > 0 && data.alerts && <AlertBanner alerts={data.alerts} lines={[...new Set(alerts.map((a) => a.line))]} />}
      {orderedPlatforms.map((p) => {
        const defaultCollapsed = isPlatformDefaultCollapsed(slug, p);
        const expanded = !defaultCollapsed || Boolean(expandedPlatforms[p.code]);
        return (
          <PlatformCard
            key={p.code}
            platform={p}
            now={effectiveNow}
            crowd={data.crowd?.[p.code]}
            mine={mine}
            defaultCollapsed={defaultCollapsed}
            expanded={expanded}
            onToggleExpand={(nextExpanded) => {
              setExpandedPlatforms((prev) => ({ ...prev, [p.code]: nextExpanded }));
              if (!nextExpanded && userSelected?.code === p.code) setUserSelected(null);
            }}
            selectedKey={selectedEntry?.platform.code === p.code ? selectedEntry.direction.key : null}
            onSelectDirection={(key) => setUserSelected({ code: p.code, key })}
          />
        );
      })}
      <div className="flex items-center gap-3 text-[13px] text-muted">
        <p>
          {t("board.updated", { time: clock(board.now) })}
          {revalidating ? ` · ${t("snap.updating")}` : ""}
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-line px-3.5 text-[15px] font-semibold disabled:opacity-60"
        >
          <RefreshCw size={12} aria-hidden className={refreshing ? "animate-spin" : undefined} /> {t("board.refresh")}
        </button>
      </div>
      {showDock && selectedEntry && (
        <BoardingButtons
          key={`${selectedEntry.platform.code}:${selectedEntry.direction.key}`}
          variant="dock"
          surface="station"
          station={selectedEntry.platform.code}
          line={selectedEntry.platform.line}
          direction={selectedEntry.direction.key}
          destination={(selectedEntry.direction.board ?? selectedEntry.direction.label)[locale]}
          onSaved={onBoardingSaved}
          onUndone={onBoardingSaved}
          onReadingSaved={onReadingSaved}
          onReadingUndone={onReadingSaved}
          showScreenSays={true}
        />
      )}
    </section>
  );
}

function AlertBanner({ alerts, lines }: { alerts: LineAlerts; lines: string[] }) {
  const { t } = useI18n();
  const { track } = useAnalytics();
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    for (const line of lines) track("alert_view", { line: line as LineCode, status: alerts.status });
  }, [alerts.status, lines, track]);
  return (
    <div role="alert" className="rounded-xl border border-bad/40 bg-bad/10 p-3 text-[17px]">
      <p className="flex items-center gap-2 font-semibold text-bad">
        <AlertTriangle size={16} aria-hidden /> {t("alert.title")} · {lines.join(", ")}
      </p>
      {alerts.messages[0] && <p className="mt-1">{alerts.messages[0].content}</p>}
      <a
        href={BUS_APP_URL}
        className="mt-1 inline-flex min-h-[44px] items-center font-semibold text-accent underline"
        onClick={() => track("outbound_click", { domain: "bus.91208274.xyz", link_type: "bus" })}
      >
        {t("alert.bus")}
      </a>
    </div>
  );
}

function PlatformCard({
  platform,
  now,
  crowd,
  mine,
  defaultCollapsed = false,
  expanded,
  onToggleExpand,
  selectedKey,
  onSelectDirection,
}: {
  platform: BoardPlatform;
  now: number;
  crowd?: CrowdLevel;
  mine: Observation[];
  defaultCollapsed?: boolean;
  expanded: boolean;
  onToggleExpand: (nextExpanded: boolean) => void;
  selectedKey: string | null;
  onSelectDirection: (directionKey: string) => void;
}) {
  const { t, locale } = useI18n();
  const { track } = useAnalytics();
  const sent = useRef(false);
  useEffect(() => {
    if (crowd && !sent.current) {
      sent.current = true;
      track("crowd_view", { station: platform.code, line: platform.line, level: crowd });
    }
  }, [crowd, platform.code, platform.line, track]);

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => onToggleExpand(true)}
        className="panel flex min-h-[44px] w-full scroll-mb-32 items-center justify-between px-4 py-2.5 text-left font-semibold transition-colors hover:bg-panel-2/50 active:scale-95"
      >
        <span className="flex items-center gap-2">
          <span className="chip text-white text-xs font-semibold" style={{ background: platform.color }}>
            {platform.code}
          </span>
          <span className="text-[17px] font-semibold">
            {t("station.line.tapToExpand", { line: platform.lineName[locale] })}
          </span>
        </span>
        <ChevronDown size={18} className="text-muted" aria-hidden />
      </button>
    );
  }

  return (
    <article className="panel overflow-hidden">
      <header className="flex items-center justify-between border-b border-line px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="chip text-white" style={{ background: platform.color }}>
            {platform.code}
          </span>
          <span className="text-[17px] font-semibold">{platform.lineName[locale]}</span>
          {crowd && crowd !== "NA" && (
            <span className={`chip ml-2 ${crowd === "h" ? "bg-bad/15 text-bad" : crowd === "m" ? "bg-warn/15 text-warn" : "bg-go/15 text-go"}`}>
              <Users size={12} aria-hidden /> {t(`crowd.${crowd}`)}
            </span>
          )}
        </div>
        {defaultCollapsed && (
          <button
            type="button"
            onClick={() => onToggleExpand(false)}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center text-[13px] text-muted hover:text-foreground active:scale-95"
            aria-label={t("station.line.tapToCollapse", { line: platform.lineName[locale] })}
          >
            <ChevronUp size={18} aria-hidden />
          </button>
        )}
      </header>
      <div className="divide-y divide-line">
        {platform.directions.map((d) => (
          <DirectionRow
            key={d.key}
            platform={platform}
            direction={d}
            now={now}
            mine={myReadingFor(mine, platform.code, d.key)}
            selected={selectedKey === d.key}
            onSelect={() => onSelectDirection(d.key)}
          />
        ))}
      </div>
    </article>
  );
}

function DirectionRow({
  platform,
  direction,
  now,
  mine,
  selected,
  onSelect,
}: {
  platform: BoardPlatform;
  direction: BoardDirection;
  now: number;
  mine: Observation | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t, locale } = useI18n();
  const { track } = useAnalytics();
  const [voted, setVoted] = useState(false);
  const { prediction: p, view } = computeDirectionView(platform, direction, now, mine);
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    track("prediction_view", { station: platform.code, line: platform.line, direction: direction.key, confidence: p.confidence, basis: p.basis });
  }, [direction.key, p.basis, p.confidence, platform.code, platform.line, track]);

  const destination = (direction.board ?? direction.label)[locale];
  const selectedBadge = selected ? (
    <span className="chip shrink-0 bg-led/15 text-xs font-semibold text-led">
      <Check size={12} aria-hidden className="shrink-0" />
      <span>{t("board.selected")}</span>
    </span>
  ) : null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      data-direction-row={`${platform.code}:${direction.key}`}
      onClick={(e) => {
        if ((e.target as Element | null)?.closest?.("summary, details")) return;
        onSelect();
      }}
      onKeyDown={(e) => handleDirectionRowKeyDown(e, onSelect)}
      className={`min-h-[44px] scroll-mb-32 cursor-pointer border-l-[3px] px-3.5 py-2 transition-colors sm:px-4 sm:py-2.5 ${
        selected ? "border-l-led bg-led/[0.04]" : "border-l-transparent hover:bg-panel-2/40"
      }`}
    >
      <DirectionTimes view={view} now={now} destination={destination} badge={selectedBadge} />
      {view.state === "exact" && (
        <div className="mt-1.5 flex flex-wrap gap-2 text-[13px]">
          {voted ? (
            <span className="text-[15px] text-go">{t("board.thanks")}</span>
          ) : (
            (["accurate", "early", "late"] as const).map((v) => (
              <button
                key={v}
                type="button"
                className="min-h-[44px] px-3.5 py-2 inline-flex items-center justify-center rounded-full border border-line text-[15px] text-muted hover:text-foreground active:scale-95"
                onClick={(e) =>
                  handleVoteClick(e, () => {
                    track("prediction_feedback", { station: platform.code, line: platform.line, direction: direction.key, verdict: v });
                    setVoted(true);
                  })
                }
                onKeyDown={(e) => e.stopPropagation()}
              >
                {t(`board.${v}`)}
              </button>
            ))
          )}
        </div>
      )}
      <SeenToday trains={direction.seenToday ?? []} />
    </div>
  );
}
