/**
 * Client URLs for the board / planner APIs. Only the owner's app asks for
 * `detail=1` (how each train is known; never cached); `fresh=1` follows
 * the rider's own reading or tap so it shows at once. Everything else is
 * the public, CDN-cacheable answer (see server/http.ts).
 */
export type ViewOpts = { owner?: boolean; fresh?: boolean };

function withView(q: URLSearchParams, opts: ViewOpts) {
  if (opts.owner) q.set("detail", "1");
  if (opts.fresh) q.set("fresh", "1");
  return q;
}

export function boardUrl(slug: string, opts: ViewOpts = {}) {
  return `/api/board?${withView(new URLSearchParams({ station: slug }), opts)}`;
}

/** Public plan queries (owner journeys use `journey=` and are never cached anyway). */
export function planUrl(query: string, opts: ViewOpts = {}) {
  const q = new URLSearchParams(query);
  return `/api/plan?${q.has("journey") ? q : withView(q, opts)}`;
}

/** The server-rendered board is the visitors' view: refetch at once only if it is old, or for the owner's detail. */
export const SSR_BOARD_FRESH_MS = 20_000;
export function needsFirstBoardFetch(initialNow: number | null | undefined, now: number, owner: boolean) {
  return owner || !initialNow || now - initialNow >= SSR_BOARD_FRESH_MS;
}
