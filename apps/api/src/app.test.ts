import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { TEST_WEB_ORIGIN, startTestApp, type TestApp } from "./test/harness.js";

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

test("GET /health returns ok", async () => {
  const res = await app.call("GET", "/health");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true });
});

test("malformed JSON is a 400, not a 500", async () => {
  const res = await fetch(`${app.baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "invalid_json" });
});

test("a body over 100kb is a 413, not a 500, even without a token (docs/REDTEAM.md)", async () => {
  const res = await fetch(`${app.baseUrl}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "x".repeat(200_000) }),
  });
  expect(res.status).toBe(413);
  expect(await res.json()).toMatchObject({ error: "payload_too_large" });
});

test("GET /api/cities lists cities with five localities each", async () => {
  const res = await app.call<{ cities: Array<{ name: string; localities: Array<{ id: string }> }> }>("GET", "/api/cities");
  expect(res.body.cities.map((c) => c.name)).toEqual(["Bengaluru", "Pune"]);
  expect(res.body.cities[0]?.localities.map((l) => l.id)).toEqual([
    "bengaluru-central",
    "bengaluru-north",
    "bengaluru-south",
    "bengaluru-east",
    "bengaluru-west",
  ]);
});

describe("CORS: only the listed web origin, no cookies", () => {
  const preflight = (origin: string) =>
    fetch(`${app.baseUrl}/api/cart`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization" },
    });

  test("a preflight from the web app is allowed, with Authorization", async () => {
    const res = await preflight(TEST_WEB_ORIGIN);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(TEST_WEB_ORIGIN);
    expect(res.headers.get("access-control-allow-headers")).toMatch(/Authorization/);
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  test("any other origin gets no CORS headers", async () => {
    const res = await preflight("https://evil.example");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const get = await fetch(`${app.baseUrl}/health`, { headers: { origin: "https://evil.example" } });
    expect(get.headers.get("access-control-allow-origin")).toBeNull();
    expect(get.headers.get("vary")).toMatch(/Origin/);
  });
});

test("no X-Powered-By header", async () => {
  const res = await fetch(`${app.baseUrl}/health`);
  expect(res.headers.get("x-powered-by")).toBeNull();
});

test("with trustProxy 0 (local), X-Forwarded-For can't dodge the rate limit", async () => {
  // 60 eval tokens a minute per IP; each request claims a different client IP.
  const statuses: number[] = [];
  for (let i = 0; i < 61; i += 1) {
    // No body: the limiter counts it, then validation answers 400, without creating a user.
    const res = await fetch(`${app.baseUrl}/api/eval/token`, { method: "POST", headers: { "x-forwarded-for": `10.0.0.${i}` } });
    statuses.push(res.status);
  }
  expect(statuses.at(-1)).toBe(429);
});
