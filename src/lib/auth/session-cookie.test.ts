import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { cookieSecret, hasSignedSessionCookie, sessionCookieValue, signedBy } from "./session-cookie";

const SECRET = "test-secret-at-least-32-characters-long!!";
/** better-call's signed cookie: encodeURIComponent(`${value}.${base64 HMAC-SHA256}`). */
const sign = (value: string, secret = SECRET) => encodeURIComponent(`${value}.${createHmac("sha256", secret).update(value).digest("base64")}`);
const req = (cookie?: string) => new Request("https://mrt.example/api/disruptions", { headers: cookie ? { cookie } : {} });

describe("database-free signed session cookie", () => {
  it("accepts a token signed with BETTER_AUTH_SECRET (plain and __Secure- names)", async () => {
    expect(await hasSignedSessionCookie(req(`better-auth.session_token=${sign("tok123")}`), SECRET)).toBe(true);
    expect(await hasSignedSessionCookie(req(`a=1; __Secure-better-auth.session_token=${sign("tok123")}; b=2`), SECRET)).toBe(true);
  });

  it("rejects no cookie, no secret, another secret, a tampered token or a malformed value", async () => {
    expect(await hasSignedSessionCookie(req(), SECRET)).toBe(false);
    expect(await hasSignedSessionCookie(req(`better-auth.session_token=${sign("tok123")}`), undefined)).toBe(false);
    expect(await hasSignedSessionCookie(req(`better-auth.session_token=${sign("tok123", "another-secret-another-secret-another!!")}`), SECRET)).toBe(false);
    const forged = sign("tok123").replace("tok123", "tok124");
    expect(await hasSignedSessionCookie(req(`better-auth.session_token=${forged}`), SECRET)).toBe(false);
    expect(await hasSignedSessionCookie(req("better-auth.session_token=tok123"), SECRET)).toBe(false);
    expect(await hasSignedSessionCookie(req("better-auth.session_token=tok123.short="), SECRET)).toBe(false);
    // The cookie cache or other cookies are not a session token.
    expect(await hasSignedSessionCookie(req(`better-auth.session_data=${sign("tok123")}`), SECRET)).toBe(false);
  });

  it("matches Better Auth's own signer (better-auth/crypto makeSignature)", async () => {
    const cookie = encodeURIComponent(`real-token.${await makeSignature("real-token", SECRET)}`);
    expect(cookie).toBe(sign("real-token"));
    expect(await hasSignedSessionCookie(req(`__Secure-better-auth.session_token=${cookie}`), SECRET)).toBe(true);
  });

  it("uses the current BETTER_AUTH_SECRETS entry when rotation is configured, like Better Auth", () => {
    expect(cookieSecret({ BETTER_AUTH_SECRET: "legacy" })).toBe("legacy");
    expect(cookieSecret({ BETTER_AUTH_SECRETS: "2:current-one, 1:older", BETTER_AUTH_SECRET: "legacy" })).toBe("current-one");
    expect(cookieSecret({})).toBeUndefined();
  });

  it("parses the cookie header like better-call (first wins, URI-decoded)", async () => {
    const value = sessionCookieValue(`better-auth.session_token=${sign("abc")}; better-auth.session_token=other`);
    expect(value?.startsWith("abc.")).toBe(true);
    expect(await signedBy(value!, SECRET)).toBe(true);
    expect(sessionCookieValue(null)).toBeNull();
    expect(sessionCookieValue("x=1")).toBeNull();
  });
});
