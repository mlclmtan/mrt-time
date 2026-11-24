# MRT Time

Singapore MRT next-train times predicted from **timed platform screens** (what riders log from the platform's next-train screen) (there is no operator live-arrival feed), a **door-to-door commute planner** with transfers, and a **real marketing/analytics practice product** (GA4 + GTM, Meta Pixel + CAPI, Clarity, KOL and campaign tracking, experiments, SEO).

Live at <https://mrt.91208274.xyz> · v2.3.0 · spec: [SPEC.md](SPEC.md)

> This repo is public. Personal data (home/office, owner email, real trip logs and readings) lives only in the database, seeded from the gitignored `private/seed.json`. Tests use synthetic fixtures only.

## Features

| Area | What you get |
|---|---|
| Network | **Every MRT station** (146, Nov 2026): NSL, EWL incl. the Changi Airport branch, NEL, CCL (incl. Stage 6), DTL, TEL — codes, EN/中文 names, coordinates, running order, branch-aware directions named like the boards, interchange walks (estimates except Outram Park). `/stations` lists them by line, by search or **Near me**. Sources and licences: [docs/data-sources.md](docs/data-sources.md). |
| Boards | `/station/[slug]` live board per platform direction: always the next 3 trains as SGT clock times with a live countdown — exact from a platform screen logged today, otherwise "≈HH:MM ±N" estimates with an "Estimate" chip and a plain reason (wider ± in unstable windows, never an interval on its own). Under each direction a one-tap entry: "Screen says: next train to Pasir Ris in [ ] min, then [ ] min" (chips 0–15, time seen = now, 10 s undo); the card turns exact at once. **I boarded / Got off** buttons with a time (Now · −1 · −2 · −5 min · Pick time, up to 12 h back) and **Trains seen today** (signed-in owner: boarded here / shown on this platform screen / seen at another station; visitors: times only, "seen"). Crowd chips and service alerts from LTA DataMall; link to the bus app on disruption. Offline: last snapshot. |
| Prediction | `src/lib/predict/` (v2): **train sightings** (board readings, boardings, getting off) each carry an error (tap ±0.5, chosen time / board ±1, later board trains ±1.5) and are propagated along the line by ride times (+0.3 min a stop, 0.1 on measured rides, stopping above ±1.5 or at a possible short-turn); a time is exact only within 2 gaps of a known train, then "≈ ±N", then a range. A learned model per platform/direction, day type (weekday / Sat / Sun & PH) and 30-min band gives the usual gap and whether clock times **repeat** (≥ 4 of the last 5 scored days predicted within ±1 min, gap ≥ 4 min) or **drift** (ranges). Admin unstable windows still force ranges; with < 5 scored days it falls back to the v1 rules. Admin kill switch back to the v1 predictor. |
| Planner | `/plan` and the owner home: walk / ride / transfer legs, catchable train per ride, transfer catch (tight / likely / wait ~N), best/worst case, **leave at**, **arrive by** and **next 6** modes, ≤ 2 transfers between any supported stations, rain hint (data.gov.sg) pointing to the sheltered variant. Signed-in owner: a **Check disruptions** button above the planner asks LTA's service alerts about the saved journeys' lines and shows the answer inline (on demand only; see below). |
| Owner home | Journey auto-picked by time (before 14:00 SGT Home→Office, after Office→Home; a manual pick holds 2 h). **Leave now →** card (arrive ~HH:MM, best–worst, per-leg confidence + reason, best-door tip) and **Next departures** (6 rows: leave → board leg 1 → transfer catch → board leg 2 → arrive, ranges in unstable windows) with a live "leave in m:ss" countdown. Recomputes from the remaining legs right after each tap and after a board reading. |
| Owner | Google / passkey sign-in (`ALLOWED_EMAILS`), journey-aware logging with big **I boarded / Got off** buttons, time chips, the platform preselected from the journey or GPS (one tap to change) and 10 s undo; **Today's trip** timeline (edit time, delete, add a missed step, minutes waiting / riding / changing / walking); **/me/stats** (door→desk and desk→door, waits, Outram Park changes, rides, weekly trend, weekday, best time to leave); one-tap board entry for the next journey platform, saved journeys with editable leg minutes and best-door tips, "leave now" Web Push via QStash, **Check disruptions** on demand (no scheduled disruption pushes since v3.3). |
| Crowd-sourcing | **Log a train** at `/add` (one screen: station → which way, named like the board → minutes; `/submit` redirects) and the inline station-page entry post `{ station, direction, minutes[], seenAt }`; public readings: rate limit 10/hour per device + daily IP hash; auto-approved when within ±2 min of an approved reading (or same-day prediction) in the same 30-min window, else moderated in `/admin/submissions`. Hermes posts readings/events to `/api/ingest`. |
| Accuracy | `/accuracy` replays, for every real boarding, what we would have shown two minutes before and scores it (±1 min) by line, time band and station. |
| Analytics | First-party `event_log` in Neon (zod-validated, no PII), Consent Mode v2 basic, GTM/gtag mirror, Meta Pixel + CAPI dedup, Clarity, Web Vitals, Vercel Web Analytics + Speed Insights (env-flagged, analytics consent, visitors only), server-side anonymous page hits, first/last-touch UTM, internal-traffic flag, `refresh` (board Refresh / resume / update reload), Search Console verification tag, BigQuery starter SQL (sessions, funnel, retention, attribution) in `docs/bigquery/`, practice GA4 sandbox with synthetic data + cost CSV. |
| Marketing | KOLs (`/k/[handle]`, `/r/[code]`), campaign builder with QR (SVG/PNG), experiments (landing hero A/B), feedback, NPS, newsletter (Resend double opt-in) + optional Telegram channel link, `/media-kit`, EN / 繁體中文 (`/zh-Hant/...`), sitemap, robots, OG images, JSON-LD. |
| Ads | Publisher side: Google AdSense (`NEXT_PUBLIC_ADSENSE_CLIENT` + slot ids, consent-gated, non-personalised without marketing consent, `/ads.txt`) and in-house "house ads" simulating Meta feed/story and Google display/search units, with targeting, pacing, frequency cap, A/B weights, impression/viewable/click tracking, GA4 `ad_*` events and an Ads report in admin. See [docs/ads-setup.md](docs/ads-setup.md). |
| Admin | `/admin`: DAU/WAU/MAU, new vs returning, sessions, engaged time, top pages/stations/journeys, referrers/UTM, geo, device/standalone, hour × weekday heatmap, weekly retention, funnel, Web Vitals p75, API latency p50/p95, accuracy, submissions queue, campaigns, KOLs, experiments, feedback/NPS, sandbox runs, CSV export. Analysts (`ANALYST_EMAILS`) get read-only analytics. |
| PWA | Installable standalone app, safe areas, `100dvh`, version tag `v<pkg> · <sha> · <SGT build time>` on Home and Settings, update banner via `/api/version`. |

## Stack

Next.js 16 (App Router, Turbopack, `src/proxy.ts`), React 19.3, TypeScript, Tailwind 4, Drizzle ORM 0.45 + Neon (`@neondatabase/serverless`), Better Auth 1.7 (Google + passkey), zod 4, vitest 5 (+ PGlite for SQL tests), pnpm.

## Getting started

```bash
pnpm install
cp .env.example .env.local      # optional — everything works without env (fallback model, no DB)
pnpm dev                        # http://localhost:3000
```

Useful scripts:

| Command | Purpose |
|---|---|
| `pnpm test` | Unit + SQL tests (PGlite runs the generated migrations). |
| `pnpm lint` · `pnpm typecheck` | ESLint · `tsc --noEmit`. |
| `pnpm build` | Production build (needs no env). `pnpm verify:clean` builds a copy with **no** `.env*` files to prove it. |
| `pnpm smoke <baseUrl>` | Post-deploy check without a browser: main pages + APIs return 200, board / plan JSON shapes, `tiong-bahru → shenton-way` list mode gives 6 options with the Outram transfer ≤ 2 min, owner API refuses anonymous calls. |
| `pnpm db:generate` | Generate a Drizzle migration from `src/lib/db/schema.ts` into `drizzle/`. |
| `pnpm db:migrate` | Apply migrations (needs `DATABASE_URL`). |
| `pnpm db:seed` | Upsert owner data from `private/seed.json` (`--dry-run` validates only). |
| `pnpm ads:seed` | Upsert the three self-promotional house campaigns (idempotent; run by Hermes). |
| `pnpm sightings:backfill` | One train sighting per board/alight trip event logged before v2.0, and (v2.1) the error + logged time for sightings that have none (idempotent; run by Hermes after `db:migrate`; `--dry-run` counts only). |
| `pnpm sandbox:seed` | Backfill the practice GA4 property (last 3 days, MP 72 h limit). |
| `pnpm sandbox:cost --days 14 --out cost.csv` | Synthetic GA4 cost-import CSV. |
| `pnpm qstash:schedules` | Delete the old 5-minute disruption-check schedule from QStash if it still exists. Creates nothing: the app keeps no recurring QStash schedules. |
| `pnpm icons` | Re-render PWA icons. |

Local sign-in without Google: `MRT_DEV_BYPASS=1 pnpm dev` (only with `NODE_ENV=development`, and refused when `VERCEL`, `VERCEL_ENV` or `DATABASE_URL` is set). Production never bypasses auth.

## Layout

```
src/
  app/                 routes (pages, API, sitemap/robots/manifest/OG)
  proxy.ts             /zh-Hant rewrite, experiment bucket cookie, anonymous page hits
  lib/
    network/           lines, stations, directions, ride/transfer minutes, routing
    predict/           prediction engine, train sightings + propagation, learning, accuracy, auto-approval
    journey/           planner (depart / arrive-by / list), journey steps, timeline segments, prediction source
    stats/             commute stats (door→desk, waits, changes, rides, best time to leave)
    sightings/         I boarded / Got off client helpers (time chips, undo)
    analytics/         event taxonomy, consent, tags, UTM, experiments, ingest, CAPI, admin SQL
    sandbox/           synthetic GA4 MP generator, guarded sender, cost CSV
    server/            DB queries, board, readings, trips, LTA, weather, journeys, metrics
    auth/ db/ push/ i18n/
  components/          UI (board, planner, owner, admin charts, consent, VoC)
scripts/               seed, sandbox, QStash schedule cleanup, icons, clean build
drizzle/               SQL migrations
docs/                  setup guides (below)
```

## Docs

- [docs/analytics.md](docs/analytics.md) — event taxonomy, dimensions, privacy model, metric definitions
- [docs/ga4-setup.md](docs/ga4-setup.md) — GA4/GTM admin steps (key events, custom definitions, audiences, explorations, BigQuery, Looker Studio, Search Console, internal traffic, Google Ads)
- [docs/bigquery/](docs/bigquery/) — starter SQL for the GA4 BigQuery export: sessions, funnel, retention cohorts, first- vs last-touch attribution
- [docs/meta-setup.md](docs/meta-setup.md) — Pixel + Conversions API + test events
- [docs/sandbox.md](docs/sandbox.md) — practice property, Measurement Protocol limits, cost import
- [docs/kol-playbook.md](docs/kol-playbook.md) — creating KOLs, links, codes, dashboard
- [docs/ingest-api.md](docs/ingest-api.md) — Hermes ingest endpoint
- [docs/ads-setup.md](docs/ads-setup.md) — AdSense, ads.txt, consent, house campaigns, GA4 ad events
- [docs/data-sources.md](docs/data-sources.md) — station data sources and licences, network modelling notes

## Deploying (Vercel)

1. Set env vars from `.env.example` (only what you use).
2. `pnpm db:migrate` against Neon, then `pnpm db:seed` once the owner data file is in `private/`. Upgrading to v2.0: `pnpm db:migrate` (adds `train_sighting`) then `pnpm sightings:backfill`. Upgrading to v2.1: `pnpm db:migrate` (0003: `train_sighting.error_min`, `edited_at`) then `pnpm sightings:backfill` again.
3. `vercel.json` schedules `GET /api/cron/sandbox` daily at 00:30 SGT (needs `CRON_SECRET` and the sandbox GA4 env).
4. Upgrading to v3.3: disruption checks are now on demand (the **Check disruptions** button, `GET /api/disruptions`), not a 5-minute QStash schedule, which kept the Neon database awake about 20 h a day. The old schedule lives in QStash, not in this repo, so it must be deleted there. Run `pnpm qstash:schedules` once (needs `QSTASH_TOKEN`, `APP_URL`, plus `QSTASH_URL` for a regional account), or just deploy: its next call to the retired `POST /api/push/disruptions` deletes it and gets a 200. That route never reads the database or sends a push.

### Disruption checks (on demand)
`GET /api/disruptions[?lines=EWL,TEL]`, called only when the signed-in owner taps **Check disruptions**. There is no schedule, no push and no polling.
1. A **signed session cookie** is checked without the database. The HMAC signature is verified with `BETTER_AUTH_SECRET`, or the current `BETTER_AUTH_SECRETS` entry. Without one the answer is 401. This proves the browser signed in here, not that the session is still live, which is fine because the answer contains only public LTA data.
2. The **LTA Train Service Alerts** feed is always called first (cached about 90 s).
3. The **database** is read only when the page sent no `lines` (it normally sends the lines of the journeys it already loaded) **and** the feed shows an affected segment. Then a full session check and the owner's journeys are needed, and those journeys come back for the button to cache. A check with nothing affected, or with cached lines, never touches Neon. The route is deliberately not wrapped in `timed()`, because that writes an `api_metric` row.

## Privacy

No IP addresses are stored (a salted daily hash is used only for rate limits; Better Auth IP tracking is disabled). Without consent only anonymous aggregate page hits are counted; device ids exist only with analytics consent. Google/Meta/Clarity load only after consent. Event props are enums/slugs (a test fails if any schema accepts email/name/free text); feedback text and newsletter emails stay in Neon.
