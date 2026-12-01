"use client";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { FEEDBACK_CATEGORIES } from "@/lib/analytics/event-names";
import { useAnalytics } from "../analytics/analytics-provider";
import { useI18n } from "../i18n";

import { OPEN_FEEDBACK_EVENT } from "./feedback-link";

export { FeedbackLink, OPEN_FEEDBACK_EVENT } from "./feedback-link";

/**
 * Rating + category + optional text. Text goes to Neon only; analytics gets
 * rating+category. No floating button anywhere (v2.1.1: it covered the
 * first board-entry input on station pages at 393×852): the form opens
 * from the footer and Settings (`FeedbackLink`).
 */
/** `startOpen`: the link was tapped before this (idle-loaded) form was mounted. */
export function FeedbackWidget({ startOpen = false }: { startOpen?: boolean } = {}) {
  const { t, locale } = useI18n();
  const { track, deviceId } = useAnalytics();
  const [open, setOpen] = useState(startOpen);
  const [rating, setRating] = useState(0);
  const [category, setCategory] = useState<(typeof FEEDBACK_CATEGORIES)[number]>("accuracy");
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  useEffect(() => {
    const show = () => {
      setOpen(true);
      setState("idle");
    };
    window.addEventListener(OPEN_FEEDBACK_EVENT, show);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, show);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) return;
    setState("sending");
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rating, category, text: text || undefined, route: location.pathname, language: locale, deviceId: deviceId() }),
    }).catch(() => null);
    if (res?.ok) {
      track("feedback_submit", { rating, category });
      setState("done");
      setTimeout(() => setOpen(false), 1500);
    } else setState("error");
  }

  return (
    <>
      {open && (
        <div role="dialog" aria-labelledby="fb-title" className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center">
          <form onSubmit={submit} className="panel rise w-full max-w-md space-y-3 p-4">
            <div className="flex items-center">
              <h2 id="fb-title" className="text-[17px] font-semibold">
                {t("feedback.title")}
              </h2>
              <button type="button" className="ml-auto inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted hover:text-ink" onClick={() => setOpen(false)} aria-label={t("common.cancel")}>
                <X size={18} aria-hidden />
              </button>
            </div>
            {state === "done" ? (
              <p className="text-[17px] text-go">{t("feedback.thanks")}</p>
            ) : (
              <>
                <fieldset>
                  <legend className="text-[15px] text-muted">{t("feedback.rating")}</legend>
                  <div className="mt-1 flex gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={rating === n}
                        onClick={() => setRating(n)}
                        className={`flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border text-[17px] ${rating >= n ? "border-led bg-led text-black" : "border-line"}`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className="block text-[15px] text-muted">
                  {t("feedback.category")}
                  <select className="field mt-1 text-[17px]" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                    {FEEDBACK_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`feedback.cat.${c}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[15px] text-muted">
                  {t("feedback.text")}
                  <textarea className="field mt-1 text-[17px]" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} data-clarity-mask="True" />
                </label>
                <button className="btn btn-primary w-full text-[17px]" disabled={!rating || state === "sending"}>
                  {t("feedback.send")}
                </button>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
