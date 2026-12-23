import { afterAll, beforeAll, expect, test } from "vitest";
import { startTestApp, type TestApp } from "./test/harness.js";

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
