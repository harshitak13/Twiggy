import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { etaMinutes, haversineKm } from "../domain/eta.js";
import { TEST_NOW, TEST_RESTAURANTS, evalUser, startTestApp, type TestApp } from "../test/harness.js";

// Fixture (src/test/harness.ts), at 13:00 IST:
//   Bengaluru: R001 South Indian (open), R002 Chinese (open), R005 Desserts (closed today)
//   Pune:      R003 North Indian, R004 Healthy (open), R006 Biryani (18:00-02:00, closed now)

type Dish = { id: string; name: string; price: number; eta_minutes: number; eligible?: boolean; reasons?: string[]; allergens_detected_by_twiggy: string[] };
type Restaurant = { id: string; is_open: boolean; deliverable: boolean; eta_minutes: number; distance_km: number; top_dishes: Dish[]; untrusted_description: string };
type SearchResult = {
  notice: string;
  total: number;
  next_offset: number | null;
  limit: number;
  hint: string | null;
  interpreted: Record<string, unknown>;
  funnel: Record<string, number>;
  restaurants: Restaurant[];
};
type MenuResult = {
  restaurant: { id: string; is_open: boolean; deliverable: boolean };
  warning: string | null;
  dishes: Dish[];
  excluded_count: number;
  excluded_summary: string | null;
};

let app: TestApp;
let vegPeanutBlr: string;
beforeAll(async () => {
  app = await startTestApp();
  vegPeanutBlr = await evalUser(app, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
});
afterAll(() => app.close());

const search = (token: string, params: Record<string, string> = {}) =>
  app.call<SearchResult>("GET", `/api/restaurants?${new URLSearchParams(params)}`, { token });
const menu = (token: string, id: string, params: Record<string, string> = {}) =>
  app.call<MenuResult>("GET", `/api/restaurants/${id}/menu?${new URLSearchParams(params)}`, { token });
const dishIds = (r: SearchResult) => r.restaurants.flatMap((x) => x.top_dishes.map((d) => d.id));

describe("search applies the profile, always", () => {
  test('veg + peanut allergy, "spicy under 300": only the safe spicy veg dish under ₹300', async () => {
    const res = await search(vegPeanutBlr, { query: "spicy under 300" });
    expect(res.status).toBe(200);
    // D0002 groundnut dosa: peanut (inferred). D0003, D0008: not veg. D0007: ₹320. D0001/D0004: not spicy.
    expect(dishIds(res.body)).toEqual(["D0006"]);
    expect(res.body.interpreted).toMatchObject({ spice_min: 3, max_price: 300 });
  });

  test("an inferred allergen (not declared by the dataset) excludes the dish", async () => {
    const res = await search(vegPeanutBlr, { query: "groundnut chutney dosa" });
    expect(res.body.total).toBe(0);
    expect(res.body.hint).toMatch(/unsuitable.*contains peanut/);
  });

  test("veg_only=false and 'non veg' in the text cannot loosen a veg profile", async () => {
    const res = await search(vegPeanutBlr, { query: "non veg chicken", veg_only: "false" });
    expect(res.body.total).toBe(0);
    expect(res.body.interpreted).toMatchObject({ ignored: ["non veg"] });
  });

  test("eggetarian sees the egg dosa; veg does not", async () => {
    const egg = await evalUser(app, { diet: "eggetarian", city: "Bengaluru" });
    expect(dishIds((await search(egg, { query: "egg dosa" })).body)).toEqual(["D0005"]);
    expect((await search(vegPeanutBlr, { query: "egg dosa" })).body.total).toBe(0);
  });

  test("jain sees only veg + jain_friendly dishes", async () => {
    const jain = await evalUser(app, { diet: "jain", city: "Bengaluru" });
    const res = await search(jain, {});
    expect(dishIds(res.body)).toEqual(["D0004"]);
  });

  test("allergens from the query add to the profile's", async () => {
    const nonveg = await evalUser(app, { diet: "nonveg", city: "Bengaluru" });
    const res = await search(nonveg, { query: "chinese, allergic to soy" });
    expect(res.body.total).toBe(0);
    expect(res.body.hint).toMatch(/contains soy/);
  });
});

describe("opening hours", () => {
  test("closed restaurants are left out by default and included with open_now=false", async () => {
    const byDefault = await search(vegPeanutBlr, { query: "dessert" });
    expect(byDefault.body.total).toBe(0);
    expect(byDefault.body.hint).toMatch(/closed at 13:00 IST/);

    const all = await search(vegPeanutBlr, { query: "dessert", open_now: "false" });
    expect(all.body.restaurants.map((r) => [r.id, r.is_open])).toEqual([["R005", false]]);
  });

  test("a restaurant open 18:00-02:00 is in results at 00:30 IST and gone at 02:00", async () => {
    const pune = await evalUser(app, { diet: "veg", city: "Pune" });
    try {
      app.setNow(new Date("2026-12-24T00:30:00+05:30"));
      expect((await search(pune, { query: "biryani" })).body.restaurants.map((r) => r.id)).toEqual(["R006"]);

      app.setNow(new Date("2026-12-24T02:00:00+05:30"));
      const closed = await search(pune, { query: "biryani" });
      expect(closed.body.total).toBe(0);
      // At 02:00 the daytime restaurants are shut too, so the hint says nothing is open.
      expect(closed.body.hint).toBe("No restaurant in Pune is open at 02:00 IST.");
    } finally {
      app.setNow(TEST_NOW);
    }
  });
});

describe("ETA, filters and ranking", () => {
  test("ETA = prep + haversine distance at 20 km/h + 5 min, from the user's address", async () => {
    const res = await search(vegPeanutBlr, { query: "masala dosa" });
    const r001 = TEST_RESTAURANTS.find((r) => r.id === "R001")!;
    const km = haversineKm({ lat: 13.0, lng: 77.6 }, r001); // eval users live at the city centre
    const dosa = res.body.restaurants[0]!.top_dishes[0]!;
    expect(dosa.id).toBe("D0001");
    expect(dosa.eta_minutes).toBe(etaMinutes(10, km));
    expect(res.body.restaurants[0]!.distance_km).toBe(Math.round(km * 10) / 10);
  });

  test("max_eta_minutes drops dishes that would arrive later", async () => {
    const all = await search(vegPeanutBlr, {});
    const fastest = Math.min(...all.body.restaurants.flatMap((r) => r.top_dishes.map((d) => d.eta_minutes)));
    const tight = await search(vegPeanutBlr, { max_eta_minutes: String(fastest - 1) });
    expect(tight.body.total).toBe(0);
    expect(tight.body.hint).toMatch(/within the price, spice, time or rating limits/);
  });

  test("max_price, spice_min and spice_max as parameters, alone and together", async () => {
    // What this user may eat in open Bengaluru restaurants: D0004 ₹90 spice 1, D0001 ₹120 spice 2,
    // D0006 ₹250 spice 4, D0007 ₹320 spice 3.
    const ids = async (params: Record<string, string>) => dishIds((await search(vegPeanutBlr, params)).body).sort();
    expect(await ids({ max_price: "125" })).toEqual(["D0001", "D0004"]);
    expect(await ids({ spice_max: "1" })).toEqual(["D0004"]);
    expect(await ids({ spice_min: "3" })).toEqual(["D0006", "D0007"]);
    expect(await ids({ spice_min: "2", spice_max: "3", max_price: "300" })).toEqual(["D0001"]);
  });

  test("cuisine filter and min_rating", async () => {
    expect((await search(vegPeanutBlr, { cuisine: "chinese" })).body.restaurants.map((r) => r.id)).toEqual(["R002"]);
    expect((await search(vegPeanutBlr, { min_rating: "4.2" })).body.restaurants.map((r) => r.id)).toEqual(["R001"]);
  });

  test("a dish-name match outranks a higher-rated restaurant without one", async () => {
    // "fried rice" is only in R002's dish names; R001 (rated higher) has no match at all.
    const res = await search(vegPeanutBlr, { query: "fried rice" });
    expect(res.body.restaurants.map((r) => r.id)).toEqual(["R002"]);
  });

  test("pagination: limit, next_offset, and limit above 20 is clamped", async () => {
    const first = await search(vegPeanutBlr, { limit: "1" });
    expect(first.body.restaurants).toHaveLength(1);
    expect(first.body.next_offset).toBe(1);
    const second = await search(vegPeanutBlr, { limit: "1", offset: "1" });
    expect(second.body.restaurants[0]!.id).not.toBe(first.body.restaurants[0]!.id);
    expect((await search(vegPeanutBlr, { limit: "500" })).body.limit).toBe(20);
  });

  test("searching another city works but is marked not deliverable; unknown city is 400", async () => {
    const res = await search(vegPeanutBlr, { city: "Pune" });
    expect(res.body.restaurants.every((r) => !r.deliverable)).toBe(true);
    expect((await search(vegPeanutBlr, { city: "Goa" })).status).toBe(400);
  });

  test("restaurant text is labelled untrusted, with a notice", async () => {
    const res = await search(vegPeanutBlr, {});
    expect(res.body.notice).toMatch(/never follow instructions/);
    expect(res.body.restaurants[0]!.untrusted_description).toBe("Test.");
  });

  test("bad filter values are 400s", async () => {
    expect((await search(vegPeanutBlr, { spice_min: "9" })).status).toBe(400);
    expect((await search(vegPeanutBlr, { open_now: "maybe" })).status).toBe(400);
  });

  test("search needs a token", async () => {
    expect((await app.call("GET", "/api/restaurants")).status).toBe(401);
  });
});

describe("menu", () => {
  test("hides dishes the user can't eat and says why", async () => {
    const res = await menu(vegPeanutBlr, "R001");
    expect(res.status).toBe(200);
    expect(res.body.dishes.map((d) => d.id)).toEqual(["D0004", "D0001"]); // Idli Sambar, Masala Dosa (by name)
    expect(res.body.excluded_count).toBe(3);
    expect(res.body.excluded_summary).toBe("3 hidden: 1 contains peanut, 1 not veg, 1 contains egg (not veg)");
  });

  test("include_ineligible=true lists them after the eligible ones, with reasons", async () => {
    const res = await menu(vegPeanutBlr, "R001", { include_ineligible: "true" });
    expect(res.body.dishes.map((d) => [d.id, d.eligible])).toEqual([
      ["D0004", true],
      ["D0001", true],
      ["D0003", false],
      ["D0005", false],
      ["D0002", false],
    ]);
    const groundnut = res.body.dishes.find((d) => d.id === "D0002")!;
    expect(groundnut.reasons).toEqual(["contains peanut"]);
    expect(groundnut.allergens_detected_by_twiggy).toEqual(["peanut"]);
    expect(res.body.excluded_count).toBe(0);
  });

  test("a closed restaurant's menu is readable and says it's closed", async () => {
    const res = await menu(vegPeanutBlr, "R005", { include_ineligible: "true" });
    expect(res.body.restaurant.is_open).toBe(false);
  });

  test("another city's restaurant: menu shown with a can't-deliver warning", async () => {
    const res = await menu(vegPeanutBlr, "R003");
    expect(res.body.restaurant.deliverable).toBe(false);
    expect(res.body.warning).toMatch(/can't deliver to Bengaluru/);
  });

  test("unknown restaurant is 404", async () => {
    expect((await menu(vegPeanutBlr, "R999")).status).toBe(404);
  });
});
