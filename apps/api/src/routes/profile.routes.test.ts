import { afterAll, beforeAll, expect, test } from "vitest";
import { signupUser, startTestApp, type TestApp } from "../test/harness.js";

let app: TestApp;
let token: string;
beforeAll(async () => {
  app = await startTestApp();
  token = await signupUser(app, "profile@example.com");
});
afterAll(() => app.close());

test("updates diet, allergens (normalised) and budget", async () => {
  const res = await app.call("PUT", "/api/profile", {
    token,
    body: { diet: "Eggetarian", allergens: ["kaju", "milk"], defaultBudget: 450 },
  });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ diet: "eggetarian", allergens: ["dairy", "tree_nut"], defaultBudget: 450 });
});

test("picking a locality sets lat/lng from it", async () => {
  const res = await app.call("PUT", "/api/profile", { token, body: { locality: "bengaluru-north", addressLine: "Flat 4B" } });
  // North = halfway between the centre (13.0) and the northernmost restaurant (13.05).
  expect(res.body).toMatchObject({ city: "Bengaluru", lat: 13.025, lng: 77.6, addressLine: "Flat 4B" });
});

test("a locality from another city is rejected", async () => {
  const res = await app.call("PUT", "/api/profile", { token, body: { locality: "pune-north" } });
  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ error: "unknown_locality" });
});

test("raw lat/lng must be inside the city", async () => {
  expect((await app.call("PUT", "/api/profile", { token, body: { lat: 12.99, lng: 77.61 } })).status).toBe(200);
  const far = await app.call("PUT", "/api/profile", { token, body: { lat: 18.5, lng: 73.85 } });
  expect(far.status).toBe(400);
  expect(far.body).toMatchObject({ error: "location_outside_city" });
});

test("changing city moves the point to the new centre and clears the old address", async () => {
  const res = await app.call("PUT", "/api/profile", { token, body: { city: "PUNE" } });
  expect(res.body).toMatchObject({ city: "Pune", lat: 18.5, lng: 73.85, addressLine: null });
});

test("defaultBudget can be cleared with null; unknown fields are rejected", async () => {
  expect((await app.call("PUT", "/api/profile", { token, body: { defaultBudget: null } })).body).toMatchObject({
    defaultBudget: null,
  });
  expect((await app.call("PUT", "/api/profile", { token, body: { userId: "someone-else" } })).status).toBe(400);
});
