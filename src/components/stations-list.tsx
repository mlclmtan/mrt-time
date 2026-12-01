"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Star } from "lucide-react";
import { LINES, PLATFORMS, STATIONS, type Station } from "@/lib/network";
import { useAnalytics } from "./analytics/analytics-provider";
import { useI18n } from "./i18n";
import { useNearestStation } from "./geo/geo-suggest";
import {
  groupStationsByLetter,
  letterAtOffset,
  type StationTab,
} from "@/lib/stations/list";
import {
  buildStationSections,
  defaultStationTab,
  loadUsage,
  rankFrequent,
  recent,
  toggleStationPin,
  USAGE_CHANGE_EVENT,
  type StationUsageState,
} from "@/lib/stations/usage";
import { getSnapshot, saveSnapshot, ageLabel } from "@/lib/snapshot-cache";

function StationRow({
  s,
  isPinnedStation,
  onTogglePin,
  inlineNextTrain,
}: {
  s: Station;
  isPinnedStation: boolean;
  onTogglePin: (slug: string) => void;
  inlineNextTrain?: string | null;
}) {
  const { locale, href, t } = useI18n();
  const primaryName = locale === "zh-Hant" ? s.name["zh-Hant"] : s.name.en;
  const secondaryName = locale === "zh-Hant" ? s.name.en : s.name["zh-Hant"];

  return (
    <div className="panel flex h-16 min-h-[56px] items-center gap-2.5 px-3 py-2 transition-colors hover:border-led">
      {/* 44x44 star button to toggle pin */}
      <button
        type="button"
        aria-label={isPinnedStation ? t("stations.action.unpin") : t("stations.action.pin")}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted transition-transform hover:text-ink active:scale-95"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onTogglePin(s.slug);
        }}
      >
        <Star
          size={20}
          className={isPinnedStation ? "fill-led text-led" : "text-muted hover:text-ink"}
          aria-hidden
        />
      </button>

      {/* Tappable link for the station */}
      <Link href={href(`/station/${s.slug}`)} className="flex min-h-[44px] flex-1 min-w-0 items-center gap-2.5 overflow-hidden">
        {/* Line code chips: >= 13px, kept single-row so row height stays uniform */}
        <span className="flex shrink-0 items-center gap-1">
          {s.codes.map((c) => (
            <span
              key={c}
              className="chip px-2 py-0.5 text-[13px] font-semibold text-white"
              style={{ background: LINES[PLATFORMS[c].line].color }}
            >
              {c}
            </span>
          ))}
        </span>

        {/* Station names: primary >= 17px, secondary >= 13px; in zh-Hant Chinese first */}
        <div className="flex flex-1 min-w-0 flex-col justify-center overflow-hidden">
          <span className="text-[17px] font-semibold leading-tight truncate">{primaryName}</span>
          <span className="text-[13px] text-muted leading-tight truncate">{secondaryName}</span>
        </div>

        {/* Inline next train for pinned / recent rows */}
        {inlineNextTrain !== undefined && (
          <div className="ml-auto shrink-0 flex items-center justify-end min-w-[56px]">
            {inlineNextTrain === "loading" ? (
              <span className="inline-block h-4 w-10 rounded bg-panel-2 animate-pulse" aria-hidden />
            ) : (
              <span
                className="font-mono text-[17px] font-semibold tabular text-led"
                aria-label={t("stations.nextTrain")}
              >
                {inlineNextTrain}
              </span>
            )}
          </div>
        )}
      </Link>
    </div>
  );
}

function LetterIndex({
  letters,
  stickyBarHeight,
  stickyBarRef,
  onSelectLetter,
}: {
  letters: string[];
  stickyBarHeight: number;
  stickyBarRef: React.RefObject<HTMLDivElement | null>;
  onSelectLetter: (letter: string, isDrag: boolean) => void;
}) {
  const { t } = useI18n();
  const pillRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lastLetterRef = useRef<string | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [bounds, setBounds] = useState<{ top: number; bottom: number; right: number } | null>(null);

  useEffect(() => {
    const main = document.getElementById("main-scroll");
    if (!main) return;

    const update = () => {
      const mainRect = main.getBoundingClientRect();
      const stickyRect = stickyBarRef.current?.getBoundingClientRect();
      const topEdge = stickyRect
        ? Math.max(mainRect.top + stickyBarHeight, stickyRect.bottom)
        : mainRect.top + stickyBarHeight;
      setBounds({
        top: Math.max(0, Math.round(topEdge + 4)),
        bottom: Math.max(0, Math.round(window.innerHeight - mainRect.bottom + 4)),
        right: Math.max(0, Math.round(window.innerWidth - mainRect.right)),
      });
    };

    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(main);
    if (stickyBarRef.current) ro?.observe(stickyBarRef.current);
    main.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);

    return () => {
      ro?.disconnect();
      main.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [stickyBarHeight, stickyBarRef]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    };
  }, []);

  const pickAtPointer = useCallback(
    (clientY: number, isDrag: boolean) => {
      const rect = pillRef.current?.getBoundingClientRect();
      if (!rect) return;
      const letter = letterAtOffset(clientY - rect.top, rect.height, letters);
      if (!letter) return;
      setActiveLetter(letter);
      if (!isDrag || letter !== lastLetterRef.current) {
        lastLetterRef.current = letter;
        onSelectLetter(letter, isDrag);
      }
    },
    [letters, onSelectLetter],
  );

  const finishDrag = useCallback((el: HTMLElement | null, pointerId: number) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    try {
      if (el?.hasPointerCapture?.(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released
    }
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    clearTimerRef.current = setTimeout(() => {
      setActiveLetter(null);
      lastLetterRef.current = null;
    }, 240);
  }, []);

  if (!letters.length) return null;

  return (
    <div
      className="pointer-events-none fixed z-30 flex items-center justify-end"
      style={
        bounds
          ? { top: `${bounds.top}px`, bottom: `${bounds.bottom}px`, right: `${bounds.right}px` }
          : {
              top: "calc(180px + env(safe-area-inset-top, 0px))",
              bottom: "calc(64px + env(safe-area-inset-bottom, 0px))",
              right: "0px",
            }
      }
    >
      {/* Translucent floating bubble while dragging */}
      {isDragging && activeLetter && (
        <div
          aria-hidden="true"
          data-letter-bubble={activeLetter}
          className="pointer-events-none absolute right-14 top-1/2 flex h-16 w-16 -translate-y-1/2 scale-105 items-center justify-center rounded-2xl border border-led/40 bg-panel/80 text-3xl font-bold text-led shadow-lg backdrop-blur-md transition-transform duration-150 ease-out motion-reduce:scale-100 motion-reduce:transition-none"
        >
          {activeLetter}
        </div>
      )}

      {/* >= 44px wide hit strip (invisible left padding + slim visible pill) */}
      <nav
        aria-label={t("stations.index.label")}
        data-letter-index
        className="pointer-events-auto flex max-h-full w-11 min-w-[44px] touch-none select-none flex-col items-end justify-center overflow-y-auto pl-3 pr-1 no-scrollbar"
        onPointerDown={(e) => {
          e.preventDefault();
          if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
          draggingRef.current = true;
          setIsDragging(true);
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // Ignore in synthetic environments
          }
          pickAtPointer(e.clientY, false);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          pickAtPointer(e.clientY, true);
        }}
        onPointerUp={(e) => finishDrag(e.currentTarget, e.pointerId)}
        onPointerCancel={(e) => finishDrag(e.currentTarget, e.pointerId)}
      >
        <div
          ref={pillRef}
          className="flex flex-col items-center rounded-full border border-line/70 bg-panel/85 px-0.5 py-1.5 shadow-md backdrop-blur-md"
        >
          {letters.map((letter) => {
            const isActive = activeLetter === letter;
            return (
              <button
                key={letter}
                type="button"
                aria-label={t("stations.index.jump", { letter })}
                aria-current={isActive ? "true" : undefined}
                onClick={(e) => {
                  if (e.detail === 0) {
                    setActiveLetter(letter);
                    onSelectLetter(letter, false);
                  }
                }}
                className={`flex min-h-[16px] max-h-[22px] w-6 flex-1 items-center justify-center text-[12px] font-semibold leading-none transition-transform duration-100 motion-reduce:transition-none ${
                  isActive
                    ? "scale-125 font-bold text-led motion-reduce:scale-100"
                    : "text-muted hover:text-ink"
                }`}
              >
                {letter}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/**
 * Stations list with sticky search & segment bar, Pinned, Recent,
 * sticky letter headers, iOS-style vertical letter index, and deduplicated sections.
 */
export function StationsList({ initialTab }: { initialTab?: StationTab } = {}) {
  const { t, locale } = useI18n();
  const { track } = useAnalytics();
  const [query, setQuery] = useState("");
  const [usage, setUsage] = useState<StationUsageState>(loadUsage);
  const [tab, setTab] = useState<StationTab>(() => initialTab ?? defaultStationTab(loadUsage()));
  const userInteractedTab = useRef(Boolean(initialTab));
  const stickyBarRef = useRef<HTMLDivElement>(null);
  const groupRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [stickyBarHeight, setStickyBarHeight] = useState(128);
  const [pinnedArrivals, setPinnedArrivals] = useState<Record<string, string>>(
    () => getSnapshot<Record<string, string>>("stations")?.data ?? {},
  );
  const [snapshotSavedAt, setSnapshotSavedAt] = useState<number | null>(
    () => getSnapshot<Record<string, string>>("stations")?.savedAt ?? null,
  );
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const geo = useNearestStation();

  useEffect(() => {
    const el = stickyBarRef.current;
    if (!el) return;
    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) setStickyBarHeight(h);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [query]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Sync usage on change events
  useEffect(() => {
    const handleUpdate = () => {
      const u = loadUsage();
      setUsage(u);
      if (!userInteractedTab.current) {
        setTab(defaultStationTab(u));
      }
    };
    handleUpdate();
    window.addEventListener(USAGE_CHANGE_EVENT, handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener(USAGE_CHANGE_EVENT, handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const togglePinState = useCallback(
    (slug: string) => {
      const isPinned = (usage.pins || []).includes(slug);
      const action = isPinned ? ("unpin" as const) : ("pin" as const);
      track("station_pin", { action, station: slug });
      const next = toggleStationPin(slug);
      setUsage(next);
    },
    [usage.pins, track],
  );

  const pinnedSlugs = useMemo(() => usage.pins || [], [usage.pins]);
  const frequentSlugs = useMemo(() => rankFrequent(usage), [usage]);
  const recentSlugs = useMemo(() => recent(usage, 5, pinnedSlugs), [usage, pinnedSlugs]);

  // Lazily fetch inline next train for Pinned (max 3) and Recent (max 5) stations
  useEffect(() => {
    const toFetch = [...new Set([...pinnedSlugs.slice(0, 3), ...recentSlugs.slice(0, 5)])];
    if (!toFetch.length) return;

    let cancelled = false;

    const fetchBoard = async (slug: string) => {
      setIsRevalidating(true);
      try {
        const res = await fetch(`/api/board?station=${encodeURIComponent(slug)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("fetch error");
        const body = await res.json();
        if (cancelled) return;

        const platforms: Array<{ directions?: Array<{ prediction?: { arrivals?: Array<{ inMin?: number }> } }> }> =
          body?.board?.platforms ?? [];
        const arrivals = platforms
          .flatMap((p) => p.directions ?? [])
          .flatMap((d) => d.prediction?.arrivals ?? [])
          .filter((a): a is { inMin: number } => typeof a?.inMin === "number" && a.inMin >= 0);

        if (!arrivals.length) {
          setPinnedArrivals((prev) => {
            const next = { ...prev, [slug]: "—" };
            saveSnapshot("stations", next);
            setSnapshotSavedAt(Date.now());
            return next;
          });
          return;
        }

        const next = arrivals.sort((a, b) => a.inMin - b.inMin)[0];
        const text = next.inMin === 0 ? t("board.due") : t("board.in", { n: next.inMin });
        setPinnedArrivals((prev) => {
          const updated = { ...prev, [slug]: text };
          saveSnapshot("stations", updated);
          setSnapshotSavedAt(Date.now());
          return updated;
        });
      } catch {
        if (!cancelled) {
          setPinnedArrivals((prev) => ({ ...prev, [slug]: "—" }));
        }
      } finally {
        if (!cancelled) setIsRevalidating(false);
      }
    };

    toFetch.forEach((slug) => void fetchBoard(slug));

    return () => {
      cancelled = true;
    };
  }, [pinnedSlugs, recentSlugs, t]);

  // Near me analytics tracking
  const firstNear = geo.order?.[0];
  const shownNear = useRef<string | null>(null);
  useEffect(() => {
    if (tab === "near" && firstNear && shownNear.current !== firstNear) {
      shownNear.current = firstNear;
      track("geo_suggest_shown", { station: firstNear, surface: "stations" });
    }
  }, [tab, firstNear, track]);

  const sections = useMemo(
    () =>
      buildStationSections({
        stations: STATIONS,
        pins: pinnedSlugs,
        recent: recentSlugs,
        mode: tab,
        query,
        locale,
        nearOrder: geo.order,
        frequentSlugs,
      }),
    [pinnedSlugs, recentSlugs, tab, query, locale, geo.order, frequentSlugs],
  );

  const isSearching = query.trim().length > 0;
  const showLetterGrouping = !isSearching && (tab === "frequent" || tab === "az");
  const allSection = useMemo(
    () => (showLetterGrouping ? sections.find((s) => s.id === "all") ?? null : null),
    [showLetterGrouping, sections],
  );
  const letterGroups = useMemo(
    () => (allSection ? groupStationsByLetter(allSection.stations, locale) : []),
    [allSection, locale],
  );
  const indexLetters = useMemo(() => letterGroups.map((g) => g.letter), [letterGroups]);

  const scrollToLetter = useCallback((letter: string, isDrag: boolean) => {
    const el = groupRefs.current.get(letter);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({
      block: "start",
      behavior: isDrag || prefersReduced ? "auto" : "smooth",
    });
  }, []);

  return (
    <div className="space-y-4">
      {/* Sticky search + segment bar inside <main id="main-scroll"> */}
      <div
        ref={stickyBarRef}
        className="sticky top-0 z-20 -mx-4 space-y-2 bg-bg/95 px-4 py-2 backdrop-blur"
      >
        <div className="relative flex items-center">
          <Search size={20} className="pointer-events-none absolute left-3.5 text-muted" aria-hidden />
          <input
            type="search"
            className="field h-[52px] min-h-[52px] pl-11 pr-4 text-[17px] placeholder:text-muted"
            placeholder={t("stations.searchPlaceholder")}
            aria-label={t("stations.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {/* Segmented control: Frequent · Near me · A–Z · By line (each >= 44px) */}
        {!isSearching && (
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-panel p-1 text-[15px] font-medium" role="tablist">
            {(["frequent", "near", "az", "line"] as const).map((key) => {
              const active = tab === key;
              const label =
                key === "near"
                  ? t("stations.tab.nearMe")
                  : key === "line"
                    ? t("stations.tab.byLine")
                    : t(`stations.tab.${key}`);

              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`flex min-h-[44px] items-center justify-center rounded-lg px-2 text-center text-[15px] font-medium transition-colors ${
                    active ? "bg-panel-2 font-semibold text-ink shadow-sm" : "text-muted hover:text-ink"
                  }`}
                  onClick={() => {
                    userInteractedTab.current = true;
                    if (tab !== key) {
                      track("station_sort", { mode: key });
                    }
                    setTab(key);
                    if (key === "near" && geo.state !== "ok") {
                      geo.allow();
                    }
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* When searching, show search results directly */}
      {isSearching ? (
        <section aria-label={t("stations.section.search")} className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">
              {t("stations.section.search")} ({sections[0]?.stations.length ?? 0})
            </h2>
          </div>
          {sections[0]?.stations.length === 0 ? (
            <div className="panel p-4 text-center text-[17px] text-muted">
              {locale === "zh-Hant" ? "找不到符合的車站" : "No stations found"}
            </div>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {sections[0]?.stations.map((s) => (
                <li key={`search-${s.slug}`}>
                  <StationRow
                    s={s}
                    isPinnedStation={pinnedSlugs.includes(s.slug)}
                    onTogglePin={togglePinState}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          {/* Near me status message */}
          {tab === "near" && (
            <p className="text-[13px] text-muted">
              {geo.state === "denied"
                ? t("geo.denied")
                : geo.state === "locating"
                  ? t("geo.locating")
                  : t("geo.private")}
            </p>
          )}

          {/* Empty hint when frequent tab has no pinned or recent stations */}
          {tab === "frequent" && pinnedSlugs.length === 0 && recentSlugs.length === 0 && (
            <div className={`panel flex min-h-[56px] items-center justify-center p-4 text-center text-[17px] text-muted ${showLetterGrouping ? "mr-10" : ""}`}>
              {t("stations.empty.myStations")}
            </div>
          )}

          {/* Render sections: in Frequent -> Pinned (if any), Recent (if any), All stations (A-Z grouped) */}
          {/* in A-Z -> All stations (A-Z grouped); in Near me / By line -> flat list */}
          <div className="space-y-4">
            {sections.map((section) => {
              const isGroupedAll = showLetterGrouping && section.id === "all";
              return (
                <section key={section.id} className="space-y-2" aria-label={t(section.titleKey)}>
                  <div className={`flex items-center justify-between ${showLetterGrouping ? "pr-10" : ""}`}>
                    <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">
                      {t(section.titleKey)} ({section.stations.length})
                    </h2>
                    {section.id === "pinned" && (
                      <div className="flex items-center gap-2">
                        {isRevalidating && (
                          <span className="text-[13px] font-medium text-muted animate-pulse">
                            {t("snap.updating")}
                          </span>
                        )}
                        {!isRevalidating && snapshotSavedAt && ageLabel(snapshotSavedAt, now, locale) && (
                          <span className="text-[13px] font-medium text-muted">
                            {ageLabel(snapshotSavedAt, now, locale)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {isGroupedAll ? (
                    <div className="space-y-3">
                      {letterGroups.map((group) => (
                        <section
                          key={group.letter}
                          ref={(el) => {
                            if (el) groupRefs.current.set(group.letter, el);
                            else groupRefs.current.delete(group.letter);
                          }}
                          data-letter-group={group.letter}
                          aria-labelledby={`station-group-${group.letter}`}
                          className="space-y-2"
                          style={{
                            scrollMarginTop: `${stickyBarHeight}px`,
                            contentVisibility: "auto",
                            containIntrinsicSize: `auto ${40 + group.stations.length * 72}px`,
                          }}
                        >
                          <h3
                            id={`station-group-${group.letter}`}
                            className="sticky z-10 -mx-4 flex h-8 items-center border-b border-line/60 bg-bg/95 pl-4 pr-12 text-[13px] font-bold uppercase tracking-wider text-muted backdrop-blur-sm"
                            style={{ top: `${stickyBarHeight}px` }}
                          >
                            {group.letter}
                          </h3>
                          <ul className="grid gap-2 pr-10 sm:grid-cols-2">
                            {group.stations.map((s) => (
                              <li key={`${section.id}-${group.letter}-${s.slug}`}>
                                <StationRow
                                  s={s}
                                  isPinnedStation={pinnedSlugs.includes(s.slug)}
                                  onTogglePin={togglePinState}
                                />
                              </li>
                            ))}
                          </ul>
                        </section>
                      ))}
                    </div>
                  ) : (
                    <ul className={`grid gap-2 sm:grid-cols-2 ${showLetterGrouping ? "pr-10" : ""}`}>
                      {section.stations.map((s) => (
                        <li key={`${section.id}-${s.slug}`}>
                          <StationRow
                            s={s}
                            isPinnedStation={pinnedSlugs.includes(s.slug)}
                            onTogglePin={togglePinState}
                            inlineNextTrain={
                              section.id === "pinned" || section.id === "recent"
                                ? (pinnedArrivals[s.slug] ?? (isRevalidating ? "loading" : "—"))
                                : undefined
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>

          {showLetterGrouping && (
            <LetterIndex
              letters={indexLetters}
              stickyBarHeight={stickyBarHeight}
              stickyBarRef={stickyBarRef}
              onSelectLetter={scrollToLetter}
            />
          )}
        </>
      )}
    </div>
  );
}
