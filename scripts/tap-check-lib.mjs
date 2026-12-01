import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const MIN_TAP_PX = 44;

export const TAP_TARGET_SELECTOR = "a, button, [role=button], summary, select, input";

export const TAP_CHECK_ROUTES = ["/", "/stations", "/station/outram-park", "/plan"];

/**
 * Pure: returns the ignore reason if a control should be skipped by the tap-size
 * check, or null if it must meet MIN_TAP_PX × MIN_TAP_PX.
 */
export function tapTargetIgnoreReason(target) {
  if (!target.visible) return "hidden";
  if (target.tag === "input" && target.type === "hidden") return "hidden";
  if (target.inAdPlacement) return "ad_placement";
  if (target.isSrOnly) return "sr_only";
  if (target.inLetterIndex) return "letter_index";
  return null;
}

/** Pure: resolves effective clickable width/height (checkboxes/radios can use their wrapping <label>). */
export function effectiveTapBox(target) {
  const isCheckable = target.tag === "input" && (target.type === "checkbox" || target.type === "radio");
  if (isCheckable && target.labelWidth != null && target.labelHeight != null) {
    return {
      width: Math.max(target.width, target.labelWidth),
      height: Math.max(target.height, target.labelHeight),
    };
  }
  return { width: target.width, height: target.height };
}

/** Pure: evaluates whether a control is ignored or smaller than 44×44 px. */
export function evaluateTapTarget(target) {
  const reason = tapTargetIgnoreReason(target);
  const box = effectiveTapBox(target);
  const width = Math.round(box.width * 10) / 10;
  const height = Math.round(box.height * 10) / 10;
  const rawLabel = (target.text || target.ariaLabel || `<${target.tag}>`).trim().replace(/\s+/g, " ");
  const label = rawLabel.slice(0, 80) || `<${target.tag}>`;

  if (reason) {
    return { ignored: true, reason, tooSmall: false, width, height, label };
  }

  const tooSmall = box.width < MIN_TAP_PX || box.height < MIN_TAP_PX;
  return { ignored: false, reason: null, tooSmall, width, height, label };
}

/** Finds the newest Chromium binary under ~/.cache/ms-playwright/chromium-<rev>/chrome-linux<arch>/chrome. */
export function findNewestChrome(cacheRoot = join(homedir(), ".cache", "ms-playwright")) {
  if (!existsSync(cacheRoot)) return undefined;
  let entries = [];
  try {
    entries = readdirSync(cacheRoot);
  } catch {
    return undefined;
  }
  const chromiumDirs = entries
    .filter((name) => /^chromium-/.test(name))
    .sort((a, b) => {
      const na = Number(a.replace(/\D+/g, "")) || 0;
      const nb = Number(b.replace(/\D+/g, "")) || 0;
      return nb - na || b.localeCompare(a);
    });

  for (const dir of chromiumDirs) {
    const fullDir = join(cacheRoot, dir);
    let subEntries = [];
    try {
      subEntries = readdirSync(fullDir);
    } catch {
      continue;
    }
    for (const sub of subEntries) {
      if (!/^chrome-linux/.test(sub)) continue;
      const candidate = join(fullDir, sub, "chrome");
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}
