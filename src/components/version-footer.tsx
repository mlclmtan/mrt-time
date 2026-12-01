"use client";
import { currentBuild, versionLabel, type BuildInfo } from "@/lib/build-info";
import { useI18n } from "./i18n";

/**
 * Small build footer for Home and Settings, high enough on the page to be
 * seen without scrolling far: "v1.1.0 · abc1234 · 3 Nov 20:15 SGT".
 */
export function VersionFooter({ build = currentBuild(), className = "" }: { build?: BuildInfo; className?: string }) {
  const { t } = useI18n();
  return (
    <footer className={`tabular text-[13px] text-muted ${className}`} aria-label={t("settings.version")}>
      <small>{versionLabel(build)}</small>
    </footer>
  );
}
