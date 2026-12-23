import { afterAll, beforeAll, expect, test } from "vitest";
import { startTestApp, type TestApp } from "../test/harness.js";

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

test("the contract example returns a tg_ token that works as a Bearer token", async () => {
  const res = await app.call<{ token: string }>("POST", "/api/eval/token", {
    body: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
  });
  expect(res.status).toBe(200);
  expect(Object.keys(res.body)).toEqual(["token"]);
  expect(res.body.token).toMatch(/^tg_[A-Za-z0-9_-]{43}$/);

  const profile = await app.call("GET", "/api/profile", { token: res.body.token });
  expect(profile.status).toBe(200);
  // Address = centre of the city's restaurants.
  expect(profile.body).toEqual({
    diet: "veg",
    allergens: ["peanut"],
    defaultBudget: 500,
    city: "Bengaluru",
    addressLine: "Bengaluru city centre",
    lat: 13,
    lng: 77.6,
  });
});

test("allergen synonyms are normalised and the city is matched case-insensitively", async () => {
  const res = await app.call<{ token: string }>("POST", "/api/eval/token", {
    body: { diet: "jain", allergens: ["Groundnut", "nuts", "dahi"], city: "pune" },
  });
  const profile = await app.call("GET", "/api/profile", { token: res.body.token });
  expect(profile.body).toMatchObject({ diet: "jain", allergens: ["dairy", "peanut", "tree_nut"], city: "Pune" });
});

test("every call creates a separate user", async () => {
  const body = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 };
  const a = await app.call<{ token: string }>("POST", "/api/eval/token", { body });
  const b = await app.call<{ token: string }>("POST", "/api/eval/token", { body });
  expect(a.body.token).not.toBe(b.body.token);

  // Changing one user's profile must not touch the other's.
  await app.call("PUT", "/api/profile", { token: a.body.token, body: { diet: "veg" } });
  expect((await app.call("GET", "/api/profile", { token: b.body.token })).body).toMatchObject({ diet: "nonveg" });
});

test("unknown city is a 400 that lists the valid cities", async () => {
  const res = await app.call("POST", "/api/eval/token", { body: { diet: "veg", allergens: [], city: "Atlantis" } });
  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ error: "unknown_city", validCities: ["Bengaluru", "Pune"] });
});

test("unknown allergen and unknown diet are 400s", async () => {
  const allergen = await app.call<{ issues: Array<{ message: string }> }>("POST", "/api/eval/token", {
    body: { diet: "veg", allergens: ["kryptonite"], city: "Pune" },
  });
  expect(allergen.status).toBe(400);
  expect(allergen.body.issues[0]?.message).toMatch(/Unknown allergen "kryptonite"/);

  const diet = await app.call("POST", "/api/eval/token", { body: { diet: "vegan", allergens: [], city: "Pune" } });
  expect(diet.status).toBe(400);
});
