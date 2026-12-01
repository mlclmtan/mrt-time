import { describe, expect, it } from "vitest";
import { effectiveTapBox, evaluateTapTarget, tapTargetIgnoreReason } from "./tap-check-lib.mjs";

const baseTarget = {
  tag: "button",
  type: null,
  text: "I boarded",
  ariaLabel: "",
  visible: true,
  width: 48,
  height: 48,
  inAdPlacement: false,
  isSrOnly: false,
  inLetterIndex: false,
  labelWidth: null,
  labelHeight: null,
};

describe("tap-check predicate", () => {
  it("passes visible targets >= 44x44 px", () => {
    expect(evaluateTapTarget(baseTarget)).toEqual({
      ignored: false,
      reason: null,
      tooSmall: false,
      width: 48,
      height: 48,
      label: "I boarded",
    });
    expect(evaluateTapTarget({ ...baseTarget, width: 44, height: 44 }).tooSmall).toBe(false);
  });

  it("flags visible targets smaller than 44px in either dimension", () => {
    const narrow = evaluateTapTarget({ ...baseTarget, width: 36, height: 44, text: "Chip" });
    expect(narrow.ignored).toBe(false);
    expect(narrow.tooSmall).toBe(true);
    expect(narrow.width).toBe(36);
    expect(narrow.height).toBe(44);
    expect(narrow.label).toBe("Chip");

    const short = evaluateTapTarget({ ...baseTarget, width: 120, height: 32, text: "", ariaLabel: "Close" });
    expect(short.ignored).toBe(false);
    expect(short.tooSmall).toBe(true);
    expect(short.label).toBe("Close");
  });

  it("ignores invisible elements, hidden inputs, ads, .sr-only, and letter-index letters", () => {
    expect(tapTargetIgnoreReason({ ...baseTarget, visible: false, width: 0, height: 0 })).toBe("hidden");
    expect(tapTargetIgnoreReason({ ...baseTarget, tag: "input", type: "hidden" })).toBe("hidden");
    expect(tapTargetIgnoreReason({ ...baseTarget, inAdPlacement: true, width: 20, height: 20 })).toBe("ad_placement");
    expect(tapTargetIgnoreReason({ ...baseTarget, isSrOnly: true, width: 1, height: 1 })).toBe("sr_only");
    expect(tapTargetIgnoreReason({ ...baseTarget, inLetterIndex: true, width: 24, height: 16 })).toBe("letter_index");

    for (const patch of [
      { visible: false, width: 10, height: 10 },
      { inAdPlacement: true, width: 10, height: 10 },
      { isSrOnly: true, width: 1, height: 1 },
      { inLetterIndex: true, width: 24, height: 16 },
    ]) {
      const res = evaluateTapTarget({ ...baseTarget, ...patch });
      expect(res.ignored).toBe(true);
      expect(res.tooSmall).toBe(false);
    }
  });

  it("uses wrapping <label> hit area for checkboxes/radios and still fails if label is < 44x44", () => {
    const wrappedCheckbox = {
      ...baseTarget,
      tag: "input",
      type: "checkbox",
      text: "",
      width: 24,
      height: 24,
      labelWidth: 320,
      labelHeight: 44,
    };
    expect(effectiveTapBox(wrappedCheckbox)).toEqual({ width: 320, height: 44 });
    expect(evaluateTapTarget(wrappedCheckbox).tooSmall).toBe(false);

    const smallLabelCheckbox = { ...wrappedCheckbox, labelWidth: 100, labelHeight: 30 };
    expect(evaluateTapTarget(smallLabelCheckbox).tooSmall).toBe(true);

    const bareCheckbox = { ...wrappedCheckbox, labelWidth: null, labelHeight: null };
    expect(evaluateTapTarget(bareCheckbox).tooSmall).toBe(true);
  });
});
