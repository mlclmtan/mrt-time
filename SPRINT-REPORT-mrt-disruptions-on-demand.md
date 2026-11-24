# Sprint report: MRT disruption checks on demand (v3.3.0)

Branch `sprint/20261124-mrt-disruptions-on-demand`. Committed locally. Nothing was pushed or deployed.

## Why
The QStash schedule (every 5 min, SGT 05:00–00:59) called `POST /api/push/disruptions`. Every call read every active journey, plus a `last_disruption:*` setting per owner, from Neon. That kept the shared Neon database awake about 20 h a day and used up the free compute quota. Scheduled alerts aren't needed, so disruption checks now happen only when the owner taps a button.

## What changed, by requirement

### 1. No schedule; the POST route is no longer the entry point
- **`scripts/qstash-schedules.ts`** no longer creates anything. `pnpm qstash:schedules` now **deletes** the old disruption-check schedule if it still exists, then stops. A test checks that the script has no `schedules.create` or `cron:`. The npm script keeps its name so any habit or automation that runs it now removes the schedule instead of recreating it.
- **`POST /api/push/disruptions`** is retired. It sends no push, calls no LTA and reads no database (a test enforces this):
  - not configured: 410;
  - unsigned call: 401;
  - verified call from QStash: deletes every schedule that posts to this URL and answers 200, so QStash doesn't retry.
  
  The point is that **the live schedule disappears on its first call after deploy**, even if nobody runs the script.
- Nothing else recreated it. `vercel.json` has only the daily sandbox cron (also tested). "Leave now" reminders are one-off `publishJSON` messages, not schedules, and are unchanged.
- `disruptionsUrl()` was renamed `legacyDisruptionsUrl()`, which is used only for that cleanup. `src/lib/push/disruptions.ts` and its push-message builder were deleted; `BUS_APP_URL` moved to `src/lib/disruptions.ts`.

### 2. "Check disruptions" button (signed-in owner)
- **Where:** above the planner form, on `/plan` and in owner Home's planner, where the alert/bus-link copy already lives. It shows only for the signed-in owner, the only role with saved journeys.
- **How it looks:** full width on phones (`sm:w-auto` on wider screens), a 44 px touch target, a warning icon and the label "Check disruptions" (zh-Hant 查看服務狀況). It shows "Checking…" while busy.
- **Result, inline in an `aria-live` region:**
  - **Clear:** "No disruptions on EWL, TEL · Checked 08:12".
  - **Hit:** "EWL disruption" or "EWL delay", then each affected saved journey with its lines, the affected stations by name, LTA's message, the "Try a bus instead →" link and the time checked.
  - **Feed unavailable:** says so. It never reports "clear" when it doesn't know.
  - **Errors:** "Please sign in again." on a 401, otherwise "Couldn't check. Try again."
- LTA's `CGL` (airport branch) and `CEL` alerts count as our EWL and CCL. The mapping now lives in `src/lib/disruptions.ts` and is shared with the propagation pause (`pausedLines`), so the two can't drift apart.

### 3. LTA first; the database only when the journeys are needed
`GET /api/disruptions[?lines=EWL,TEL]` (`src/lib/server/disruptions.ts`, wired in `src/app/api/disruptions/route.ts`):
1. **Database-free sign-in gate:**
   - It checks that the request carries a Better Auth session cookie whose HMAC signature matches `BETTER_AUTH_SECRET`, or the current `BETTER_AUTH_SECRETS` entry (`src/lib/auth/session-cookie.ts`). Otherwise it answers 401 and does nothing else.
   - A test signs with Better Auth's own `better-auth/crypto` `makeSignature` and confirms the formats match.
   - Under `MRT_DEV_BYPASS=1 pnpm dev` it lets the local dev user through.
2. **LTA Train Service Alerts are always fetched first.**
3. **The database is read only if** the request carried no `lines` **and** the feed has an affected segment. In that case it runs a full `getSession()` (401 if the session is gone), and for the owner reads the saved journeys. Those journeys come back in the response and the button keeps them for the next tap. Other roles get the network-wide answer.
4. **Client-side journey cache:** both pages already load the owner's journeys to render, so they pass each journey's lines to the button. Every check from the UI sends `lines` and never touches Neon, whether or not something is disrupted. The no-`lines` database path is only a fallback, for when the page couldn't load journeys.
5. The route is **not** wrapped in `timed()`. That helper writes an `api_metric` row after every response, which would wake Neon on every tap; a test guards this.

**Trade-off of the gate:** a valid signature proves this browser signed in here; it does not prove the session wasn't revoked in the database. That is acceptable because, on the database-free path, the answer contains only public LTA data (the same alerts `/api/board` gives every visitor). Anything user-specific goes through the full `getSession()`. I chose this because the alternative, `getSession()` on every check, would read Neon on most taps. Better Auth's 5-minute cookie cache is never refreshed by server renders here (no `nextCookies` plugin), so it is usually expired when someone taps.

### 4. No background polling
The component has no `setInterval`, `setTimeout`, `useEffect` or visibility listener, and exactly one `fetch`, inside the tap handler. A source-scan test enforces this. The LTA response is still cached about 90 s on the server, so rapid taps don't hammer LTA.

## Files
- **New:**
  - `src/lib/disruptions.ts`: pure check, view model, line mapping, `BUS_APP_URL`
  - `src/lib/server/disruptions.ts`: handler with injectable dependencies
  - `src/app/api/disruptions/route.ts`
  - `src/lib/auth/session-cookie.ts`
  - `src/components/plan/disruption-check.tsx`
  - tests: `src/lib/disruptions.test.tsx`, `src/lib/server/disruptions.test.ts`, `src/lib/auth/session-cookie.test.ts`, `src/app/api/push/disruptions/route.test.ts`
- **Changed:**
  - `scripts/qstash-schedules.ts`, `src/app/api/push/disruptions/route.ts`
  - `src/lib/push/config.ts`, `src/lib/push/qstash.ts` (`deleteSchedulesTo`), `src/lib/server/lta.ts`
  - `src/components/plan/planner.tsx`, `src/components/owner/owner-home.tsx`, `src/app/plan/page.tsx`, `src/components/board/live-board.tsx` (import only)
  - `src/lib/i18n/dict-v3.ts` (EN + zh-Hant), `src/lib/misc.test.ts` (the old push test was removed)
  - `public/sw.js` (comment only), `package.json` (3.1.3 → 3.3.0)
- **Deleted:** `src/lib/push/disruptions.ts`
- **Docs:**
  - `SPEC.md`: §7 and §10 updated; new **§22 Disruption checks on demand**; Backlog renumbered to §23.
  - `README.md`: Planner/Owner rows, the `pnpm qstash:schedules` row, a deploy/upgrade step and an "On-demand disruption checks" section.
  - `REVAMP-PROGRESS.md`: one row.

## Verification (run in this worktree)
| Check | Result |
|---|---|
| `pnpm lint` | 0 errors. 1 warning that was already there (`src/lib/stations/usage.ts:119` `_usage`), not from this change. |
| `pnpm typecheck` | Clean |
| `pnpm test` | **52 files, 433 tests passed**. Baseline before the change: 48 files, 406 tests. One old push test was removed and 28 new tests were added. |
| `pnpm build` | Compiled successfully, no warnings. `/api/disruptions` is listed as a dynamic route. |

**Not verified here** (headless run: starting a server, `curl` and outside network calls aren't allowed):
- a real tap in a browser;
- a live LTA response;
- a real QStash schedule deletion. The deletion logic is tested against a fake client.

## What you need to do
1. **Delete the live QStash schedule.** It lives in Upstash, not in the repo. Either:
   - run `pnpm qstash:schedules` once (needs `QSTASH_TOKEN`, `APP_URL`, plus `QSTASH_URL` for a regional account), or
   - just deploy; the schedule's next call deletes it.
   
   Then confirm in the Upstash console that no schedule targets `/api/push/disruptions`. **If `APP_URL` has changed since the schedule was created**, neither route will match it: delete it by hand in the console.
2. Old `app_setting` rows named `last_disruption:<userId>` are no longer used. They are harmless; delete them if you like. No migration is needed.

## Merging with `sprint/mrt-20261123` (unmerged, also based on v3.1.3, claims v3.2.0)
That branch had already taken v3.2.0, so this one is **v3.3.0** to avoid two different builds called "v3.2.0". Expected overlaps:
- **`src/app/api/push/disruptions/route.ts`:** that branch changes one line of the old cron (`lineAlerts(undefined, { wait: "full" })`). **Keep this branch's version** (the retired route).
- **`src/lib/server/lta.ts`:** both add an import at the top. Keep both: `createSwrCache` and `ourAlertLine`.
- **`package.json`:** the version.
- **Follow-up after merging:** that branch makes `lineAlerts()` give up after 1.5 s on a cold cache unless called with `{ wait: "full" }`. A user tapping a button should wait for LTA, so in `src/app/api/disruptions/route.ts` change `alerts: () => lineAlerts()` to `alerts: () => lineAlerts(undefined, { wait: "full" })`. Otherwise a cold tap can wrongly show "unavailable".
- Its changes to `planner.tsx`, `owner-home.tsx`, `dict-v3.ts` and `SPEC.md` are in different places from this branch's and should merge cleanly.

## Notes and possible follow-ups
- The button isn't on the v3 **Trip** screen (`/trip`). It could go there too, using the same component with the journeys that page already has.
- Other things that still wake Neon, but only when someone uses the app:
  - owner page renders (session and journeys);
  - `timed()` API routes (`api_metric`);
  - visitors' server-side page-hit logging;
  - the daily `/api/cron/sandbox` job, if its env is set.
  
  None runs every 5 minutes.
