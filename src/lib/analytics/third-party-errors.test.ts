/**
 * Production showed repeated `client_error` "Script error." with no file:
 * cross-origin noise (ads / tag managers / extensions). They are tagged
 * `third_party` and the client_error_repeated symptom ignores them, old
 * untagged rows included. Real Postgres (PGlite) for the queries.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { classifyErrorKind, isThirdPartyError } from "./health";
import { validateEvent } from "./events";
import { clientErrorGroupsQuery, evaluateSymptoms, healthCountsQuery, isThirdPartyErrorGroup } from "./symptoms";
import { runRows } from "./aggregates";
import { eventLog } from "../db/schema";
import { testDb } from "@/test/pglite";

const ORIGIN = "https://mrt.example";

describe("classifying client errors", () => {
  it('"Script error." with no file is third-party', () => {
    expect(classifyErrorKind({ kind: "error", msg: "Script error." }, ORIGIN)).toBe("third_party");
    expect(classifyErrorKind({ kind: "error", msg: "Script error", file: "" }, ORIGIN)).toBe("third_party");
  });

  it("files on another origin or in an extension are third-party", () => {
    expect(isThirdPartyError({ msg: "x is undefined", file: "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js" }, ORIGIN)).toBe(true);
    expect(isThirdPartyError({ msg: "boom", file: "chrome-extension://abcdef/content.js" }, ORIGIN)).toBe(true);
    expect(isThirdPartyError({ msg: "boom", file: "safari-web-extension://abc/inject.js" }, ORIGIN)).toBe(true);
    expect(classifyErrorKind({ kind: "rejection", msg: "boom", file: "https://www.googletagmanager.com/gtm.js" }, ORIGIN)).toBe("third_party");
  });

  it("our own errors keep their kind", () => {
    expect(classifyErrorKind({ kind: "error", msg: "TypeError: a is null", file: `${ORIGIN}/_next/static/chunks/app-123.js` }, ORIGIN)).toBe("error");
    expect(classifyErrorKind({ kind: "error", msg: "TypeError: a is null" }, ORIGIN)).toBe("error");
    expect(classifyErrorKind({ kind: "rejection", msg: "Failed to fetch" }, ORIGIN)).toBe("rejection");
    // An error boundary catch is always ours, whatever the message.
    expect(classifyErrorKind({ kind: "boundary", msg: "Script error." }, ORIGIN)).toBe("boundary");
  });

  it("the event schema accepts kind third_party", () => {
    expect(validateEvent("client_error", { kind: "third_party", msg: "Script error.", route: "/" }).ok).toBe(true);
  });
});

describe("client_error_repeated ignores third-party noise", () => {
  it("rule engine skips tagged and old untagged Script error groups", () => {
    expect(isThirdPartyErrorGroup({ msg: "Script error.", file: null })).toBe(true);
    expect(isThirdPartyErrorGroup({ msg: "TypeError", file: null })).toBe(false);
    expect(evaluateSymptoms({ clientErrorGroups: [{ msg: "Script error.", file: null, line: 0, count: 40 }] })).toEqual([]);
    expect(evaluateSymptoms({ clientErrorGroups: [{ msg: "TypeError", file: "page.js", line: 1, count: 3 }] })).toHaveLength(1);
  });

  let db: Awaited<ReturnType<typeof testDb>>["db"];
  const range = { from: new Date("2026-11-20T00:00:00Z"), to: new Date("2026-11-24T00:00:00Z") };
  const row = (props: Record<string, unknown>) => ({ ts: new Date("2026-11-22T02:00:00Z"), name: "client_error", aggregateOnly: true, route: "/", props: { route: "/", ...props } });

  beforeAll(async () => {
    ({ db } = await testDb());
    await db.insert(eventLog).values([
      // Old (pre-v3.2) untagged cross-origin noise.
      ...Array.from({ length: 5 }, () => row({ kind: "error", msg: "Script error.", line: 0, col: 0 })),
      // New tagged noise.
      ...Array.from({ length: 4 }, () => row({ kind: "third_party", msg: "x is undefined", file: "adsbygoogle.js", line: 1 })),
      // Our own bug.
      ...Array.from({ length: 3 }, () => row({ kind: "error", msg: "TypeError: a is null", file: "page-abc.js", line: 10 })),
    ]);
  });

  it("the groups query and the health count only see our own errors", async () => {
    const groups = await runRows<{ msg: string; file: string | null; count: number }>(db, clientErrorGroupsQuery(range));
    expect(groups).toEqual([{ msg: "TypeError: a is null", file: "page-abc.js", line: 10, count: 3 }]);
    const [counts] = await runRows<{ client_error: number }>(db, healthCountsQuery(range));
    expect(counts.client_error).toBe(3);
  });
});
