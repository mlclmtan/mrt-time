"use client";
import { useI18n } from "../i18n";

/** Window event that opens the feedback form (footer / Settings link). */
export const OPEN_FEEDBACK_EVENT = "mrt:feedback";

/**
 * "Feedback" as a plain link (footer, Settings): opens the form. Its own
 * small module, so the form itself (feedback-widget.tsx) can load on idle.
 */
export function FeedbackLink({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={className ?? "inline-flex min-h-[44px] min-w-[44px] items-center underline"}
      onClick={() => window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT))}
    >
      {t("feedback.cta")}
    </button>
  );
}
