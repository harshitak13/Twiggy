import { describe, expect, it } from "vitest";
import { openSession, sealSession, SESSION_MAX_AGE_SECONDS, type Session } from "./sessionToken";

const SECRET = "test-session-secret-that-is-long-enough";
const session: Session = { jwt: "api.jwt.value", mcpToken: "tg_secret", mcpTokenId: "tok-1", email: "a@b.in" };

describe("session cookie", () => {
  it("round-trips, and the sealed value doesn't contain the MCP token in readable form", async () => {
    const sealed = await sealSession(session, SECRET);
    expect(sealed).not.toContain("tg_secret");
    expect(await openSession(sealed, SECRET)).toEqual(session);
  });

  it("rejects a missing, tampered, foreign or expired cookie", async () => {
    const sealed = await sealSession(session, SECRET);
    expect(await openSession(undefined, SECRET)).toBeNull();
    expect(await openSession(`${sealed.slice(0, -4)}AAAA`, SECRET)).toBeNull();
    expect(await openSession(sealed, "another-secret-that-is-also-long-enough")).toBeNull();

    const longAgo = new Date(Date.now() - (SESSION_MAX_AGE_SECONDS + 60) * 1000);
    expect(await openSession(await sealSession(session, SECRET, longAgo), SECRET)).toBeNull();
  });
});
