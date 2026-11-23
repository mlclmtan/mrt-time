"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { OPEN_FEEDBACK_EVENT } from "./feedback-link";

const FeedbackWidget = dynamic(() => import("./feedback-widget").then((m) => m.FeedbackWidget), { ssr: false });
const NpsPrompt = dynamic(() => import("./nps-prompt").then((m) => m.NpsPrompt), { ssr: false });

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * The feedback form and the NPS prompt render nothing on first paint, so
 * their code loads once the page is idle (or at once if "Feedback" is
 * tapped first, opening the form). Keeps them out of every route's first
 * bundle and hydration.
 */
export function IdleWidgets() {
  const [ready, setReady] = useState(false);
  const [openFeedback, setOpenFeedback] = useState(false);
  useEffect(() => {
    if (ready) return;
    const w = window as IdleWindow;
    const go = () => setReady(true);
    const tappedFirst = () => {
      setOpenFeedback(true);
      setReady(true);
    };
    window.addEventListener(OPEN_FEEDBACK_EVENT, tappedFirst);
    const idle = w.requestIdleCallback ? w.requestIdleCallback(go, { timeout: 4000 }) : null;
    const timer = idle == null ? window.setTimeout(go, 2000) : null;
    return () => {
      window.removeEventListener(OPEN_FEEDBACK_EVENT, tappedFirst);
      if (idle != null) w.cancelIdleCallback?.(idle);
      if (timer != null) clearTimeout(timer);
    };
  }, [ready]);
  if (!ready) return null;
  return (
    <>
      <FeedbackWidget startOpen={openFeedback} />
      <NpsPrompt />
    </>
  );
}
