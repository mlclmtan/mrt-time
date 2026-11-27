import { describe, expect, it } from "vitest";
import { STATIONS, type Station } from "@/lib/network";
import {
  filterStations,
  getLineGroups,
  groupStationsByLetter,
  letterAtOffset,
  sortAlphabetical,
  sortFrequent,
  sortNearby,
} from "./list";

describe("Stations list helpers", () => {
  const sampleStations = STATIONS.filter((s) =>
    ["outram-park", "tiong-bahru", "shenton-way", "orchard"].includes(s.slug)
  );

  it("filters stations by English name, Chinese name, code, or slug", () => {
    // English name
    const en = filterStations(sampleStations, "outram");
    expect(en.map((s) => s.slug)).toEqual(["outram-park"]);

    // Chinese name
    const zh = filterStations(sampleStations, "歐南園");
    expect(zh.map((s) => s.slug)).toEqual(["outram-park"]);

    // Code prefix
    const code = filterStations(sampleStations, "te17");
    expect(code.map((s) => s.slug)).toEqual(["outram-park"]);

    // Partial code prefix
    const codePartial = filterStations(sampleStations, "ew");
    expect(codePartial.length).toBeGreaterThanOrEqual(2);

    // Empty query returns all
    expect(filterStations(sampleStations, "")).toHaveLength(sampleStations.length);
  });

  it("sorts alphabetical for en and zh-Hant", () => {
    const enSorted = sortAlphabetical(sampleStations, "en");
    expect(enSorted[0].name.en.toLowerCase().startsWith("o")).toBe(true);

    const zhSorted = sortAlphabetical(sampleStations, "zh-Hant");
    expect(zhSorted.length).toBe(sampleStations.length);
  });

  it("sorts frequent stations first, then falls back to A-Z", () => {
    // Empty frequent slugs falls back to alphabetical
    const fallback = sortFrequent(sampleStations, [], "en");
    const alpha = sortAlphabetical(sampleStations, "en");
    expect(fallback.map((s) => s.slug)).toEqual(alpha.map((s) => s.slug));

    // Shenton Way ranked first
    const ranked = sortFrequent(sampleStations, ["shenton-way", "outram-park"], "en");
    expect(ranked[0].slug).toBe("shenton-way");
    expect(ranked[1].slug).toBe("outram-park");
  });

  it("sorts nearby stations based on GPS distance order", () => {
    const near = sortNearby(sampleStations, ["tiong-bahru", "orchard"], "en");
    expect(near[0].slug).toBe("tiong-bahru");
    expect(near[1].slug).toBe("orchard");
  });

  it("groups stations by line", () => {
    const groups = getLineGroups();
    expect(groups.length).toBe(6);
    expect(groups.map((g) => g.code)).toEqual(["NSL", "EWL", "NEL", "CCL", "DTL", "TEL"]);

    const ewGroup = groups.find((g) => g.code === "EWL");
    expect(ewGroup?.stations.length).toBeGreaterThan(10);
    expect(ewGroup?.stations.some((s) => s.slug === "outram-park")).toBe(true);
  });

  describe("groupStationsByLetter", () => {
    const makeStation = (slug: string, en: string, zh: string): Station => ({
      slug,
      name: { en, "zh-Hant": zh },
      codes: ["EW1"],
      lat: 1.3,
      lng: 103.8,
    });

    it("groups all 146 stations once under sorted English letters in both en and zh-Hant", () => {
      for (const locale of ["en", "zh-Hant"] as const) {
        const groups = groupStationsByLetter(STATIONS, locale);
        expect(groups.length).toBeGreaterThan(15);

        const letters = groups.map((g) => g.letter);
        expect(letters).toEqual([...letters].sort((a, b) => a.localeCompare(b, "en")));

        const flattened = groups.flatMap((g) => g.stations.map((s) => s.slug));
        expect(flattened).toHaveLength(STATIONS.length);
        expect(new Set(flattened).size).toBe(STATIONS.length);

        const oneNorthGroup = groups.find((g) => g.stations.some((s) => s.slug === "one-north"));
        expect(oneNorthGroup?.letter).toBe("O");
      }
    });

    it("preserves stable order within each group and places non-letters under # at the end", () => {
      const input = [
        makeStation("b2", "Bishan", "碧山"),
        makeStation("num1", "1-North", "一北"),
        makeStation("a1", "Admiralty", "海軍部"),
        makeStation("b1", "Bedok", "勿洛"),
        makeStation("b2", "Bishan", "碧山"), // duplicate slug ignored
        makeStation("sym", "@Depot", "車廠"),
      ];

      const groups = groupStationsByLetter(input, "zh-Hant");
      expect(groups.map((g) => g.letter)).toEqual(["A", "B", "#"]);
      expect(groups[0].stations.map((s) => s.slug)).toEqual(["a1"]);
      expect(groups[1].stations.map((s) => s.slug)).toEqual(["b2", "b1"]);
      expect(groups[2].stations.map((s) => s.slug)).toEqual(["num1", "sym"]);
    });

    it("returns empty array for empty input", () => {
      expect(groupStationsByLetter([], "en")).toEqual([]);
    });
  });

  describe("letterAtOffset", () => {
    const letters = ["A", "B", "C", "D"];

    it("maps vertical offsets across the strip to the corresponding letter", () => {
      expect(letterAtOffset(0, 100, letters)).toBe("A");
      expect(letterAtOffset(24.9, 100, letters)).toBe("A");
      expect(letterAtOffset(25, 100, letters)).toBe("B");
      expect(letterAtOffset(50, 100, letters)).toBe("C");
      expect(letterAtOffset(75, 100, letters)).toBe("D");
      expect(letterAtOffset(99.9, 100, letters)).toBe("D");
    });

    it("clamps out-of-range offsets and handles empty/invalid strips", () => {
      expect(letterAtOffset(-20, 100, letters)).toBe("A");
      expect(letterAtOffset(100, 100, letters)).toBe("D");
      expect(letterAtOffset(250, 100, letters)).toBe("D");
      expect(letterAtOffset(10, 0, letters)).toBeNull();
      expect(letterAtOffset(10, -50, letters)).toBeNull();
      expect(letterAtOffset(10, 100, [])).toBeNull();
      expect(letterAtOffset(Number.NaN, 100, letters)).toBeNull();
    });
  });
});
