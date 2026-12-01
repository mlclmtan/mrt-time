#!/usr/bin/env node
/**
 * Automated tap-target size check at 393×852 (mobile, touch):
 * fails (exit 1) if any visible interactive control is < 44×44 px.
 *
 *   pnpm tap-check http://localhost:3000
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  MIN_TAP_PX,
  TAP_CHECK_ROUTES,
  TAP_TARGET_SELECTOR,
  evaluateTapTarget,
  findNewestChrome,
} from "./tap-check-lib.mjs";

const base = (process.argv[2] || process.env.SMOKE_BASE_URL || "").replace(/\/+$/, "");
if (!/^https?:\/\//.test(base)) {
  console.error("Usage: pnpm tap-check <baseUrl>   e.g. pnpm tap-check http://localhost:3000");
  process.exit(2);
}

const require = createRequire(import.meta.url);

function loadPlaywrightCore() {
  const explicit = process.env.PLAYWRIGHT_CORE_PATH?.trim();
  if (explicit) {
    const candidates = [resolve(explicit), explicit];
    for (const id of candidates) {
      try {
        return require(id);
      } catch {
        // try next
      }
    }
    return null;
  }
  try {
    return require("playwright-core");
  } catch {
    return null;
  }
}

const pw = loadPlaywrightCore();
if (!pw?.chromium) {
  console.log("tap-check skipped: playwright-core not installed");
  process.exit(0);
}

const chromePath =
  process.env.CHROME_PATH?.trim() && existsSync(process.env.CHROME_PATH.trim())
    ? process.env.CHROME_PATH.trim()
    : findNewestChrome();

const browser = await pw.chromium.launch({
  ...(chromePath ? { executablePath: chromePath } : {}),
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox"],
});

const failures = [];

try {
  const baseUrl = new URL(base);
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });
  const nowSec = Math.floor(Date.now() / 1000);
  await context.addCookies([
    {
      name: "mrt_consent",
      value: `v1.a0.m0.${nowSec}`,
      domain: baseUrl.hostname,
      path: "/",
    },
  ]);

  const page = await context.newPage();

  for (const route of TAP_CHECK_ROUTES) {
    await page.goto(`${base}${route}`, { waitUntil: "networkidle", timeout: 30_000 });
    await page.waitForTimeout(300);

    const targets = await page.evaluate((selector) => {
      return Array.from(document.querySelectorAll(selector)).map((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const visibleByCheck =
          typeof el.checkVisibility === "function"
            ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
            : style.display !== "none" && style.visibility !== "hidden" && parseFloat(style.opacity) !== 0;
        const visible = visibleByCheck && rect.width > 0 && rect.height > 0;
        const tag = el.tagName.toLowerCase();
        const type = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : null;

        let labelWidth = null;
        let labelHeight = null;
        if (tag === "input" && (type === "checkbox" || type === "radio")) {
          const label = el.closest("label") || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
          if (label) {
            const lr = label.getBoundingClientRect();
            labelWidth = lr.width;
            labelHeight = lr.height;
          }
        }

        return {
          tag,
          type,
          text: (el.innerText || el.textContent || "").trim(),
          ariaLabel: el.getAttribute("aria-label") || "",
          visible,
          width: rect.width,
          height: rect.height,
          inAdPlacement: Boolean(el.closest("[data-ad-placement]")),
          isSrOnly: Boolean(el.closest(".sr-only")),
          inLetterIndex: Boolean(el.closest("[data-letter-index]")),
          labelWidth,
          labelHeight,
        };
      });
    }, TAP_TARGET_SELECTOR);

    for (const target of targets) {
      const result = evaluateTapTarget(target);
      if (result.tooSmall) {
        failures.push({
          page: route,
          tag: target.tag,
          label: result.label,
          width: result.width,
          height: result.height,
        });
      }
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`✘ tap-check found ${failures.length} control(s) smaller than ${MIN_TAP_PX}×${MIN_TAP_PX} px:`);
  for (const f of failures) {
    console.error(`  ${f.page}  <${f.tag}> "${f.label}"  ${f.width}×${f.height} px`);
  }
  process.exit(1);
}

console.log(`✔ tap-check passed: all visible controls ≥ ${MIN_TAP_PX}×${MIN_TAP_PX} px across ${TAP_CHECK_ROUTES.join(", ")}`);
process.exit(0);
