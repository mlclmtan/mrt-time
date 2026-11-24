import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/push/qstash", async (original) => {
  const actual = await original<typeof import("@/lib/push/qstash")>();
  return { ...actual, verifyQStash: vi.fn(actual.verifyQStash), qstashClient: vi.fn() };
});

import { deleteSchedulesTo, qstashClient, verifyQStash } from "@/lib/push/qstash";
import { POST } from "./route";

const LEGACY = "https://mrt.example/api/push/disruptions";
const fakeClient = (destinations: string[]) => {
  const deleted: string[] = [];
  const client = {
    schedules: {
      list: async () => destinations.map((destination, i) => ({ scheduleId: `s${i}`, destination })),
      delete: async (id: string) => void deleted.push(id),
    },
  };
  return { client, deleted };
};
const env = {
  DATABASE_URL: "postgres://unused",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  VAPID_SUBJECT: "mailto:x@example.com",
  QSTASH_TOKEN: "token",
  QSTASH_CURRENT_SIGNING_KEY: "sig-current",
  QSTASH_NEXT_SIGNING_KEY: "sig-next",
  APP_URL: "https://mrt.example",
};
const post = (headers: Record<string, string> = {}) => POST(new Request(LEGACY, { method: "POST", headers, body: "" }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(verifyQStash).mockClear();
});

describe("retired POST /api/push/disruptions (no longer scheduled)", () => {
  it("deleteSchedulesTo removes only schedules posting to that URL", async () => {
    const { client, deleted } = fakeClient([LEGACY, "https://mrt.example/api/push/deliver", LEGACY]);
    expect(await deleteSchedulesTo(client, LEGACY)).toBe(2);
    expect(deleted).toEqual(["s0", "s2"]);
  });

  it("410 Gone when QStash isn't configured", async () => {
    expect((await post()).status).toBe(410);
  });

  it("401 for an unsigned call", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect((await post()).status).toBe(401);
  });

  it("a verified call from the leftover schedule deletes it and answers 200 (no retry, no push, no database)", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { client, deleted } = fakeClient([LEGACY, "https://mrt.example/api/push/deliver"]);
    vi.mocked(verifyQStash).mockResolvedValueOnce({ ok: true, body: "" });
    vi.mocked(qstashClient).mockReturnValueOnce(client as never);
    const res = await post({ "upstash-signature": "signed" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ retired: true, removed: 1 });
    expect(deleted).toEqual(["s0"]);
    expect(vi.mocked(verifyQStash).mock.calls[0]?.[1]).toBe(LEGACY);
  });
});
