import { describe, expect, it } from "vitest";
import { createSwrCache } from "./swr-cache";

function setup(coldWaitMs = 50) {
  let now = 1_000_000;
  const cache = createSwrCache<string>({ ttlMs: 90_000, failTtlMs: 30_000, staleMaxMs: 600_000, coldWaitMs, clock: () => now });
  return { cache, advance: (ms: number) => (now += ms) };
}

describe("stale-while-revalidate cache", () => {
  it("serves a fresh value without calling upstream again", async () => {
    const { cache, advance } = setup();
    let calls = 0;
    const load = async () => `v${++calls}`;
    expect(await cache.get("k", load)).toBe("v1");
    advance(60_000);
    expect(await cache.get("k", load)).toBe("v1");
    expect(calls).toBe(1);
  });

  it("serves the stale value at once and refreshes in the background", async () => {
    const { cache, advance } = setup();
    let release!: (v: string) => void;
    let calls = 0;
    await cache.get("k", async () => "old");
    advance(120_000);
    const slow = () => {
      calls++;
      return new Promise<string>((r) => (release = r));
    };
    // Two requests while the refresh is running: both get the old value, one upstream call.
    expect(await cache.get("k", slow)).toBe("old");
    expect(await cache.get("k", slow)).toBe("old");
    expect(calls).toBe(1);
    release("new");
    await Promise.resolve();
    await Promise.resolve();
    expect(await cache.get("k", slow)).toBe("new");
  });

  it("shares one upstream call between concurrent cold misses", async () => {
    const { cache } = setup(1000);
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return "v";
    };
    const [a, b] = await Promise.all([cache.get("k", load), cache.get("k", load)]);
    expect([a, b]).toEqual(["v", "v"]);
    expect(calls).toBe(1);
  });

  it("caps a cold wait and keeps the fetch going for the next request", async () => {
    const { cache } = setup(20);
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 60));
      return "late";
    };
    const started = Date.now();
    expect(await cache.get("k", load)).toBeNull();
    expect(Date.now() - started).toBeLessThan(55);
    await new Promise((r) => setTimeout(r, 80));
    expect(await cache.get("k", load)).toBe("late");
    expect(calls).toBe(1);
  });

  it("remembers a failure for failTtl instead of retrying on every request", async () => {
    const { cache, advance } = setup();
    let calls = 0;
    const failing = async () => {
      calls++;
      throw new Error("down");
    };
    expect(await cache.get("k", failing)).toBeNull();
    expect(await cache.get("k", failing)).toBeNull();
    expect(calls).toBe(1);
    advance(31_000);
    expect(await cache.get("k", failing)).toBeNull();
    expect(calls).toBe(2);
  });

  it("keeps serving the last good value when a refresh fails (until staleMax)", async () => {
    const { cache, advance } = setup();
    await cache.get("k", async () => "good");
    advance(100_000);
    expect(await cache.get("k", async () => null)).toBe("good");
    await Promise.resolve();
    advance(10_000);
    expect(await cache.get("k", async () => null)).toBe("good");
    advance(600_000);
    expect(await cache.get("k", async () => null)).toBeNull();
  });

  it('"full" waits for a fresh value once the TTL has passed (crons)', async () => {
    const { cache, advance } = setup();
    await cache.get("k", async () => "old");
    advance(120_000);
    expect(await cache.get("k", async () => "new", "full")).toBe("new");
    advance(120_000);
    expect(await cache.get("k", async () => null, "full")).toBe("new");
  });
});
