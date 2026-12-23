import { afterAll, beforeAll, expect, test } from "vitest";
import { signupUser, startTestApp, type TestApp } from "../test/harness.js";

type TokenJson = { id: string; label: string | null; token?: string; revokedAt: string | null };

let app: TestApp;
let session: string;
beforeAll(async () => {
  app = await startTestApp();
  session = await signupUser(app, "tokens@example.com");
});
afterAll(() => app.close());

test("create returns the plaintext once; list never does", async () => {
  const created = await app.call<TokenJson>("POST", "/api/tokens", { token: session, body: { label: "claude desktop" } });
  expect(created.status).toBe(201);
  expect(created.body.token).toMatch(/^tg_/);

  const list = await app.call<{ tokens: TokenJson[] }>("GET", "/api/tokens", { token: session });
  expect(list.body.tokens).toHaveLength(1);
  expect(list.body.tokens[0]).toMatchObject({ id: created.body.id, label: "claude desktop", revokedAt: null });
  expect(JSON.stringify(list.body)).not.toContain(created.body.token);
  expect(JSON.stringify(list.body)).not.toMatch(/hash/i);
});

test("a revoked token is rejected", async () => {
  const created = await app.call<TokenJson>("POST", "/api/tokens", { token: session, body: {} });
  const apiToken = created.body.token!;
  expect((await app.call("GET", "/api/profile", { token: apiToken })).status).toBe(200);

  const revoked = await app.call<TokenJson>("DELETE", `/api/tokens/${created.body.id}`, { token: session });
  expect(revoked.status).toBe(200);
  expect(revoked.body.revokedAt).not.toBeNull();

  expect((await app.call("GET", "/api/profile", { token: apiToken })).status).toBe(401);
  // Revoking again is harmless.
  expect((await app.call("DELETE", `/api/tokens/${created.body.id}`, { token: session })).status).toBe(200);
});

test("a made-up tg_ token is rejected", async () => {
  expect((await app.call("GET", "/api/profile", { token: "tg_madeup" })).status).toBe(401);
});
