"use client";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { BUS_APP_URL, disruptionView, linesOf, type DisruptionCheck as CheckResult, type DisruptionJourney, type DisruptionView } from "@/lib/disruptions";
import { stationForCode } from "@/lib/network";
import { clock } from "@/lib/format";
import { useI18n } from "../i18n";

type State = { status: "idle" | "busy" } | { status: "done"; view: DisruptionView } | { status: "error"; signIn: boolean };

/**
 * "Check disruptions" (v3.3): one request per tap, never on a timer. The
 * saved journeys' lines come from the page (already loaded), so a check
 * normally reads only LTA's feed; if the page had none, the journeys the
 * server returns are kept here for the next tap.
 */
export function DisruptionCheck({ journeys }: { journeys: DisruptionJourney[] }) {
  const { t, locale } = useI18n();
  const [known, setKnown] = useState(journeys);
  const [state, setState] = useState<State>({ status: "idle" });
  const busy = state.status === "busy";

  async function check() {
    setState({ status: "busy" });
    const lines = linesOf(known);
    const res = await fetch(`/api/disruptions${lines.length ? `?lines=${lines.join(",")}` : ""}`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as CheckResult | null) : null;
    if (!body) return setState({ status: "error", signIn: res?.status === 401 });
    const cache = body.journeys ?? known;
    if (body.journeys) setKnown(body.journeys);
    setState({ status: "done", view: disruptionView(body, cache) });
  }

  const name = (code: string) => stationForCode(code)?.name[locale] ?? code;
  return (
    <section className="space-y-2" aria-label={t("disrupt.check")}>
      <button type="button" className="btn btn-secondary min-h-11 w-full gap-2 px-3 py-2 text-[15px] sm:w-auto" onClick={() => void check()} disabled={busy} aria-busy={busy}>
        <TriangleAlert size={16} aria-hidden /> {busy ? t("disrupt.checking") : t("disrupt.check")}
      </button>
      <div aria-live="polite">
        {state.status === "error" && <p className="rounded-lg bg-warn/10 px-3 py-2 text-[17px] text-warn">{t(state.signIn ? "disrupt.signIn" : "disrupt.failed")}</p>}
        {state.status === "done" && state.view.kind === "unavailable" && (
          <p className="rounded-lg bg-warn/10 px-3 py-2 text-[17px] text-warn">{t("disrupt.unavailable")}</p>
        )}
        {state.status === "done" && state.view.kind === "clear" && (
          <p className="rounded-lg bg-go/10 px-3 py-2 text-[17px] text-go">
            {state.view.lines?.length ? t("disrupt.clear", { lines: state.view.lines.join(", ") }) : t("disrupt.clearAll")} ·{" "}
            {t("disrupt.checked", { time: clock(state.view.checkedAt) })}
          </p>
        )}
        {state.status === "done" && state.view.kind === "hit" && (
          <div className="space-y-1 rounded-lg bg-bad/10 px-3 py-2 text-[17px] text-bad">
            <p className="font-semibold">{t(state.view.severity === "disruption" ? "disrupt.disruption" : "disrupt.delay", { lines: state.view.lines.join(" & ") })}</p>
            {state.view.journeys.length > 0 && (
              <ul>
                {state.view.journeys.map((j) => (
                  <li key={j.key}>
                    {j.name} · {j.lines.join(", ")}
                  </li>
                ))}
              </ul>
            )}
            {state.view.stations.length > 0 && <p className="break-words">{t("disrupt.stations", { stations: state.view.stations.map(name).join(", ") })}</p>}
            {state.view.message && <p className="break-words text-[15px]">{state.view.message}</p>}
            <p className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-muted">{t("disrupt.checked", { time: clock(state.view.checkedAt) })}</span>
              <a className="inline-flex min-h-[44px] items-center underline" href={BUS_APP_URL}>
                {t("alert.bus")}
              </a>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
