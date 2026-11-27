# Sprint report: v3.2.0 (branch `sprint/mrt-20261123`, base v3.1.3 `c44d200`)

Unattended run, nothing pushed or deployed. No migrations, no new dependencies. Followed `.work/PLAN-REVIEW.md` order: 1a → 1b → 1c → 4 → 5 → 3 → 2 → 7 → 6.

**Checks (all on the final commit):** `pnpm exec tsc --noEmit` clean · `pnpm lint` 0 errors (1 old warning, `src/lib/stations/usage.ts:119`, not touched) · `pnpm test` 56 files / 474 tests pass · `pnpm build` passes (no `SecurityFatalError` this time). `package.json` is at 3.2.0.

**Nothing here was measured in a browser or against production.** This VM has no browser and can't start a server. Every LCP, height and latency figure below is an estimate from code until Hermes measures it.

## Commits

| Commit | Item |
|---|---|
| `2a05403` | 1a: LTA / weather stale-while-revalidate |
| `016b888` | 1b: shared prediction reads, column selection, fewer serial round-trips |
| `afcb2f8` | 1c: CDN cache headers |
| `62a8e28` | 4: tap telemetry |
| `11789b8` | 5: third-party "Script error." |
| `b858061` | 3: owner gets no ad slots |
| `edd5528` | 2: LCP |
| `e55391f` | 7: Trip idle / missed train |
| `35dbeb7`, `e0b7360` | 6: UX acceptance fixes |

## Items 1–7

### 1. API latency: done in code, p95 not measured

What each request was waiting on, and what changed:

- **LTA and weather calls (most likely the biggest p95 cost):**
  - The cache used to expire every 90 s, after which the request waited on LTA for up to 5 s. Failures weren't cached, and nothing stopped duplicate calls. Outram Park also fetched crowd data for 3 lines one after another.
  - New `src/lib/server/swr-cache.ts:65` (`createSwrCache`) fixes this:
    - An old value up to 10 min is served at once while it refreshes in the background (`after()`).
    - Concurrent misses share one fetch.
    - Failures are remembered for 30 s.
    - A cold miss waits at most 1.5 s.
  - Used by `lta.ts:73` (crowd lines now in parallel, `lta.ts:108`) and `weather.ts`.
  - The disruption cron passes `wait: "full"`, so it always gets a fresh value.
- **Database reads:**
  - Readings and sightings for a set of platforms or lines are now shared for 15 s between requests on one instance (`src/lib/server/prediction-cache.ts:29` `cachedRead`, `observations.ts:108-109`, `sightings.ts` `loadSightings`). Stations on the same line share the line-wide reads.
  - The cache is only used within 60 s of the wall clock: future plans, scoring snapshots and back-dated readings read fresh.
  - **The owner always reads fresh:** detail board, saved-journey plans and `/api/commute`.
  - Every write on the instance clears the cache: readings, public sightings, trip-event sync / delete / undo, and admin moderation.
- **Smaller reads:** queries select only the columns prediction uses (`observationColumns` `observations.ts:16`, `sightingColumns` `sightings.ts:27`). Device id, IP hash and provenance are no longer read.
- **Fewer serial round-trips:**
  - `ownerJourneys` is cached for 60 s per user and cleared on save (`journeys.ts:50`).
  - `getSession` is wrapped in React `cache()` (`auth/server.ts:80`).
  - The accuracy row is written after the response (`trips.ts:129`).
  - Public readings run their moderation reads and both rate-limit buckets in parallel (`readings.ts`, `predict/readings.ts` `hitPublicLimits`).
  - `/trip` loads the journey's predictions in parallel with today's taps (`journeys.ts:148` `journeyPredictionData`, `owner-home-data.ts`).
  - `experimentAssignments` runs once per render, and active experiments share one read (`experiments.ts:31`).
- **CDN caching:**
  - `/api/board`, `/api/predict` and the public `/api/plan` now return `public, max-age=0, s-maxage=15, stale-while-revalidate=30` (`http.ts:17`, `viewParams` `http.ts:31`).
  - Without `?detail=1` these routes **never read the session**: everyone, the owner included, gets the visitors' view, so a cached answer can't carry owner detail.
  - `?detail=1` is sent only by the owner's app. It checks the session and is `no-store`.
  - `?fresh=1` (after the rider's own reading or tap, and on manual Refresh) skips every cache.
  - `/api/commute`, `journey=` plans and all errors stay `no-store`.
  - Client side: `src/lib/board-fetch.ts`. A visitor no longer refetches a board the server rendered less than 20 s ago (`live-board.tsx:92`).
- **Tests:**
  - `swr-cache.test.ts`
  - `external.test.ts` "LTA requests" (crowd in parallel, alerts deduped, an error not retried every request)
  - `query-layer.test.ts`:
    - a cold Outram board issues at most 5 queries
    - a second visitor board within 15 s issues 0
    - the owner's detail board always reads fresh
    - stations on one line share reads
    - a saved reading clears the cache
    - later-time plans bypass the cache
    - no device / IP / provenance columns
  - `app/api/cache-headers.test.ts` (10 cases, including "the owner without detail=1 gets the same public answer" and "errors are never cached")
  - `lib/board-fetch.test.ts`

### 2. LCP on `/` and `/trip`: done (structural), not measured

- **LCP elements:** the visitor landing hero `<h1>` / `<section>` on `/`, and the "Now" card's 48 px NEXT figure on `/trip`. Both now paint straight from the server HTML: the `.rise` fade-in from opacity 0 is removed from the landing and KOL heroes, the Trip "Now" card and owner Home's leave-now panel. The site uses system fonts only, so there are no web fonts to wait for.
- **Consent sheet:** the layout reads the consent cookie and passes it to the provider (`layout.tsx:48,53`). A first-time visitor's sheet is now in the server HTML instead of appearing after hydration.
- **Third parties:**
  - The AdSense library and Clarity now load with `lazyOnload` (`scripts.ts:106`, `adsense.ts:65`). Both are queue-based, so nothing calls them before they load.
  - The consent, GTM/gtag and Meta stubs stay `afterInteractive` because `page_view` is pushed into their queues on mount.
  - Ad slots now wait for AdSense's own filled/unfilled verdict, up to 8 s (`ad-slot.tsx:13`).
- **Overlays:** the feedback form and NPS prompt load on idle (`components/voc/idle-widgets.tsx`). Tapping "Feedback" first mounts and opens the form. `InstallPrompt` stays eager because `beforeinstallprompt` can fire early. Ad slots already reserve their 300 px height, so they don't cause layout shift.
- **`/trip`** streams behind `loading.tsx`, so its LCP is the server data time; that is item 1, plus one fewer serial round-trip.
- **Bundle (not rewritten):** zod and every event schema reach the client through `validateEvent`, in a shared chunk of about 140 KB uncompressed (`.next/static/chunks/1bh-…js`). The largest shared chunks are about 228 / 156 / 140 / 112 KB uncompressed.
- **Tests:** `components/lcp.test.tsx` (no `.rise` on the landing or Trip LCP blocks, consent sheet rendered from `initialConsent`, idle widgets absent from the first render, lazy tags).

### 3. Station page length / ads: done; length estimated

- `AdSlot` returns null unless `userType === "visitor"` (`ad-slot.tsx:42`). The owner and analysts get no reserved 300 px, no house-ad request and no impression. This covers the station, planner and landing slots.
- The station page also skips both slots and the "Sponsored" heading on the server when there is a session (`station/[slug]/page.tsx:46,75,101`). For visitors the ads stay after the whole board.
- **Estimated Outram Park board height** (owner, 393 px wide, NE collapsed): about 1,450–1,550 px from the top of `main`, against the 1,700 px budget.
  - This includes this sprint's additions: the 44 px "seen today" rows, the 44 px Refresh button, and the phone "then" line (about +26 px per expanded direction).
  - **Hermes must measure it.**
- Station boarding buttons stay 44 px, not 56 (per the plan review: 56 px would break the budget).
- **Tests:** `app/station/[slug]/page.test.tsx`: "visitors: both ad slots come after the whole board" and "the owner and analysts never get an ad slot or the Sponsored heading".

### 4. Telemetry gaps: done

- **Root cause:** `track()` dropped every non-health event without consent. The home-screen app has its own cookie jar, so the owner was probably unconsented there.
- **Two more gaps:**
  - `trip_tap` fired only from the Trip primary button.
  - The station boarding buttons returned before `track` when a tap was queued (underground) or failed.
- **The fix:**
  - `CONSENT_FREE_EVENTS` and a pure `shouldSend()` (`events.ts:223,230`), used in `analytics-provider.tsx:90`.
  - Without consent these events are stored aggregate-only: no device or session id. They reach GA4 only with consent, and Meta never.
  - `trackTripTap()` (`trip-helpers.ts:356`) is called at the tap, before the network, from:
    - the Trip screen, primary and secondary buttons (`trip-screen.tsx:255`)
    - owner Home (`owner-home.tsx:228`)
    - station boards and the Log tab (`boarding-buttons.tsx:101`)
  - `trip_tap` gains an optional `surface` field.
- The privacy copy (en and zh-Hant, `privacy.body`) and `docs/analytics.md` now say what is counted without consent.
- **Tests:** `lib/analytics/tap-telemetry.test.ts`:
  - the `shouldSend` truth table
  - unconsented rows are aggregate-only with null ids
  - every surface × kind passes the schema
  - a fake `track` receives the event
  - each surface calls `trackTripTap` before its network call

### 5. `client_error` "Script error.": done

- `classifyErrorKind()` (`health.ts:70`, applied at `health.ts:288` before the file is cut to its basename) tags these as `kind: "third_party"`:
  - "Script error." with no file
  - a file on another origin
  - an extension URL

  Error-boundary catches always stay ours.
- `clientErrorGroupsQuery` and `healthCountsQuery` skip them, and so do older untagged "Script error." rows with no file (`symptoms.ts:214`), so the 7-day window stops flagging at once. The rule engine skips them too (`symptoms.ts:61`).
- **Tests:** `lib/analytics/third-party-errors.test.ts` (classifier, schema, rule engine, PGlite queries).

### 6. UX review acceptance table: audited; small fixes done (table below)

**Fixed this sprint:**

- **44 px targets:**
  - header Sign in (was 36 px) and 中文 switch (was about 30 px); header padding went from 12 to 4 px, so the bar is no taller
  - board Refresh
  - station nearby pills and "All stations"
  - FAQ questions
  - "Trains seen today"
- **Nothing under 12 px on user screens:**
  - Trip rail chips and names (were 9–10 px)
  - on-board transfer card
  - board NEXT / THEN / ± labels and the Estimate chip
  - line chips
  - planner "(SGT)", NPS scale, ad label, version footer
- **Hard-coded strings:** "Cancel" on the board and "Close" on the Trip sheets now come from the dictionary (`common.close` added).
- **Phones:** the two "then" times on station boards now show as a compact line of 17 px or more, each `≈` time with its `±` (`direction-times.tsx:98`). They were shown on `sm+` only.

**Tests:** `components/ux-acceptance.test.tsx`, plus `board-view.test.ts` (updated so every `≈` keeps its `±`).

### 7. Owner Home / Trip polish: done; fit needs re-measuring

- **Before (the bug):** the idle Trip line kept counting from `rows[0]` after it was missed, and its "next" pointed at the platform's next train, which can't be reached from home.
- **Now:** `tripLeaveState()` and `catchableArrivals()` (`trip-helpers.ts:290,306`) share `activeDeparture` (`trip-helpers.ts:271`) with owner Home. It moved from `commute-panel`, which re-exports it with the same semantics.
- **The idle card:**
  - One line of 17 px or more: "Leave in m:ss" with "Leave by HH:MM" (`trip-screen.tsx:824`).
  - After a miss: "Missed it · leave in m:ss" for the next catchable departure.
  - "Departed" when every listed departure has gone.
- The big NEXT figure and the two THEN times are now the **catchable departures' trains** (`trip-screen.tsx:421`). They fall back to the platform board when nothing is left.
- **Fit:** the row was replaced, not added. Its text grew from 14 to 17 px (about +5 px), and the card gaps went from 12 to 10 px (−8 px), so the net height change should be ≤ 0. **Re-measure at 393×852 and 375×667.**
- **Tests:**
  - `lib/journey/trip-leave.test.ts`: leave in / leave now / missed / departed, the same rule as the commute panel, catchable trains, ranged ±
  - `trip-screen.test.tsx`: now expects the catchable trains

## UX review acceptance table (§4)

| Criterion | Target | Status | Evidence / note |
|---|---|---|---|
| Journeys a / b | ≤ 5 taps, 0 typing, 0 page changes | **Met (code)** | Trip: I boarded → Got off → I boarded → Got off = 4 taps on one screen (`primaryActionForTrip`, trip-screen tests). |
| Journey c | ≤ 1 tap, 0 typing | **Met (code)** | `/app` sends visitors to `/stations`; Pinned / Recent rows show the next train inline (`stations-list.tsx:79`). |
| Trip screen at 393×852 and 852×393 | Next train + main button, no scrolling | **Partial** | 393×852 fitted before (Hermes); this sprint's net height change is ≤ 0 (re-measure, and 375×667). **852×393 not met**: no landscape two-column layout. |
| Transfer board visible while on board | 0 taps after "I boarded" | **Met** | On-board card shows the transfer platform's next 3 trains + catch (test "shows arrival time at next stop and transfer platform's trains when on board"). |
| Main action position | Top edge ≥ 568 pt on Trip, Station sheet, Log | **Partial** | Trip met (button docked at the bottom). Station and Log **not met**: boarding buttons are inline per direction, with no sheet. |
| Every interactive element | ≥ 44×44 pt (automated check in `pnpm smoke`) | **Not met** | No automated computed-size check exists in `smoke.mjs`. The offenders the review measured are fixed (item 6); the rest are unaudited in a browser. |
| Main buttons | ≥ 56 pt (Trip: 72) | **Partial** | Trip 72 / 48 met. Station and Log "I boarded / Got off" are 44 px, kept compact for item 3's two-screen budget (owner decision). |
| Glanceable text | ≥ 17 pt; body ≥ 17; nothing < 12 | **Partial** | Glanceable met (NEXT 32–48 px, countdown, door tip 17, catch 17, then 17). Nothing < 12 px met on user screens (test), except the house-ad creatives (they mimic Google / Meta formats) and admin. **Body 17 not met** (much body copy is 14–16 px). |
| `/stations` first screen | Pinned + Recent above the fold; ≤ 2,500 px with lines folded | **Met (code)** | Sections exist, lines fold (`stations-list.test.tsx`). Height: measure live. |
| Outram Park page | ≤ 2,000 px; first NEXT ≤ 400 pt | **Partial** | First NEXT is about 300 pt from the top (estimate). Whole page: owner about 2,000 px (estimate, borderline). **Visitor exceeds** 2,000 because of the two 300 px ad slots after the board (by design). |
| Tab bar | 5 items, no horizontal scroll, pill ≤ 300 ms | **Met** | Owner 5 items, visitor 4 (More), pill `duration-200` (`tab-bar.tsx:102`). |
| Taps saved | Tap time = tap moment (±1 s); toast with seconds; no time chip before the tap | **Met** | `nowMs()` at the tap; `formatToastSeconds`; time chips appear only in timeline edits. |
| Standalone | No footer; header never under the status bar | **Met (code)** | `@media (display-mode: standalone) .site-footer {display:none}`; `safe-top` on the header itself. Check on a device. |

## For Hermes to verify live

1. **Cache headers.** Curl with and without the owner's session cookie:
   - `/api/board?station=outram-park` should return `cache-control: public, max-age=0, s-maxage=15, stale-while-revalidate=30`. A second request should show `x-vercel-cache: HIT` (or STALE).
   - `&detail=1` with the owner cookie should be `no-store` and include how each train is known. Without the cookie it should be `no-store` with the public view.
   - Should be `no-store`: `/api/commute`, `/api/plan?journey=…`, and 404s.
   - Also check that Vercel doesn't strip or override `s-maxage`.
2. **p95 after a day of traffic** (`/api/admin/symptoms`). `timed()` records origin requests only, so CDN hits won't lower the stored p95. Compare warm and cold separately. Low-volume p95 is partly Neon autosuspend and function cold start: check the Neon autosuspend setting and the region.
3. **LCP by route and `user_type`.** `web_vital` is still sent only with consent. Note that the route is `location.pathname` when the page is hidden, which can differ from where it loaded.
4. **Outram Park height at 393×852**, as owner and as visitor:
   - board ≤ 1,700 px from the top of `main`
   - first NEXT ≤ 400 pt
   - visitor ads after the board
   - no `data-ad-placement` for the owner
5. **Trip screen fit at 393×852 and 375×667** (`scrollHeight == innerHeight`), in the idle, on-board and changing-trains states.
6. **Tap telemetry.** After the owner's next boarding, `event_log` should have `trip_tap` (with `surface`). They are `aggregate_only` rows if the app has no consent.
7. **Symptoms.** `client_error_repeated` should no longer flag "Script error.".
8. **AdSense fill rate** after switching the library to `lazyOnload` (slots now wait up to 8 s for its verdict).
9. **Fresh visitor (no cookie).** The consent sheet should be in the first paint, and the Feedback link should still open the form.

## Open concerns

- **Per-instance caches.**
  - The prediction, journeys and experiments caches live in module scope, per serverless instance.
  - A write clears only its own instance, so another instance can serve a visitor's board up to 15 s stale. The CDN can add up to 15 + 30 s.
  - The owner always reads fresh. Visitors refetch with `fresh=1` after their own write.
- **`fresh=1` and `detail=1` bypass every cache for anyone.** That costs the same as every request did before this sprint.
- **Rate limits.** Both buckets are now hit in parallel, so a request the IP bucket refuses also counts toward the device bucket (minor).
- **Consent-free tap events.** The three tap events are now stored without consent (aggregate-only, no location or ids). The owner should confirm the updated privacy wording (en and zh-Hant).
- **Not done (larger work):**
  - landscape Trip layout
  - station / Log boarding in a bottom sheet
  - 56 px station buttons
  - an automated 44 px check in `pnpm smoke`
  - body text at 17 px
  - the zod client bundle
- **Pre-existing hard-coded English `aria-label`s, left as they were:**
  - the 7 `loading.tsx` skeletons
  - `tab-bar.tsx` "Navigation"
  - `version-footer.tsx` "Version"

SPRINT-DONE
