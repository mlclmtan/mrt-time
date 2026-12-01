/**
 * Zod-free analytics event allow-list and lightweight client helpers.
 * Kept separate from `./events` (which holds Zod schemas for server validation)
 * so client bundles never pull in Zod or every event schema.
 */

export const PAGE_TYPES = [
  "landing",
  "owner_home",
  "station",
  "planner",
  "accuracy",
  "media_kit",
  "about",
  "privacy",
  "terms",
  "submit",
  "settings",
  "admin",
  "kol",
  "sign_in",
  "other",
] as const;

export const TRIP_KINDS = [
  "door",
  "lift_lobby",
  "station_entrance",
  "tap_in",
  "at_platform",
  "board",
  "alight",
  "tap_out",
  "desk",
  "arrived",
] as const;

export const FEEDBACK_CATEGORIES = ["accuracy", "planner", "design", "bug", "idea", "other"] as const;

export const EVENT_NAMES = [
  "page_view",
  "station_view",
  "journey_view",
  "planner_query",
  "prediction_view",
  "prediction_feedback",
  "log_reading",
  "log_trip_event",
  "boarded_logged",
  "alighted_logged",
  "timeline_edit",
  "stats_view",
  "geo_suggest_shown",
  "geo_suggest_accepted",
  "submit_reading",
  "install_prompt_shown",
  "app_installed",
  "standalone_open",
  "share",
  "outbound_click",
  "refresh",
  "alert_view",
  "crowd_view",
  "feedback_submit",
  "nps_submit",
  "newsletter_signup",
  "experiment_exposure",
  "kol_landing",
  "campaign_landing",
  "consent_update",
  "ad_impression",
  "ad_viewable",
  "ad_click",
  "web_vital",
  "client_error",
  "unclean_exit",
  "long_tasks",
  "tap_queue",
  "trip_tap",
  "tap_correction",
  "tap_undo",
  "tab_nav",
  "station_pin",
  "station_sort",
] as const;

export type KnownEventName = (typeof EVENT_NAMES)[number];

const EVENT_NAME_SET: ReadonlySet<string> = new Set(EVENT_NAMES);

export const FIRST_PARTY_ONLY_EVENTS = [
  "client_error",
  "unclean_exit",
  "long_tasks",
  "tap_queue",
] as const;

export type FirstPartyOnlyEventName = (typeof FIRST_PARTY_ONLY_EVENTS)[number];

export function isFirstPartyOnly(name: string): name is FirstPartyOnlyEventName {
  return (FIRST_PARTY_ONLY_EVENTS as readonly string[]).includes(name);
}

/**
 * Stored first-party even without consent, aggregate-only (no device or
 * session id: ingest.ts): the health events, plus the three tap events the
 * Trip screen is measured by (no location, no free text). Unlike the health
 * events these still reach GA4 when consent is given; never Meta.
 */
export const CONSENT_FREE_EVENTS = [...FIRST_PARTY_ONLY_EVENTS, "trip_tap", "tap_correction", "tap_undo"] as const;

export function isConsentFree(name: string) {
  return (CONSENT_FREE_EVENTS as readonly string[]).includes(name);
}

/** Where an event may go: our own event_log, and/or GA4 / Meta (third party, consent only). */
export function shouldSend(name: string, consent: { analytics: boolean; marketing: boolean }) {
  const any = consent.analytics || consent.marketing;
  return { firstParty: any || isConsentFree(name), thirdParty: any && !isFirstPartyOnly(name) };
}

export function isEventName(value: unknown): value is KnownEventName {
  return typeof value === "string" && EVENT_NAME_SET.has(value);
}

/** Lightweight client check (full Zod schema validation runs server-side on /api/events). */
export function validateClientEvent(name: unknown, props: unknown) {
  if (!isEventName(name)) return { ok: false as const, error: "unknown_event" };
  const safeProps = props && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, unknown>) : {};
  return { ok: true as const, name, props: safeProps };
}

/** Path only: never store query strings (they can carry PII). */
export function cleanRoute(route: string) {
  return route.split(/[?#]/)[0].slice(0, 200) || "/";
}
