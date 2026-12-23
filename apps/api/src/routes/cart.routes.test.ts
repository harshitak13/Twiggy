import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { haversineKm } from "../domain/eta.js";
import { deliveryFee } from "../domain/fees.js";
import { TEST_RESTAURANTS, evalUser, startTestApp, type TestApp } from "../test/harness.js";

// Fixture (src/test/harness.ts), at 13:00 IST, users at the Bengaluru centre (13.0, 77.6):
//   R001 South Indian: D0001 Masala Dosa (veg, 120), D0002 Groundnut Chutney Dosa (veg, peanut
//        inferred), D0003 Chettinad Chicken (nonveg), D0004 Idli Sambar (veg, Jain, 90),
//        D0005 Egg Dosa (egg), D0013 Rava Dosa (unavailable)
//   R002 Chinese: D0006 Schezwan Fried Rice (veg, soy, 250), D0007 Chilli Paneer (dairy, soy, 320)
//   R005 Desserts: closed today. Pune: R003 D0010 Dal Makhani.

type Violation = { code: string; dish_id?: string };
type Cart = {
  version: number;
  restaurant: { id: string; is_open: boolean } | null;
  items: Array<{ dish_id: string; qty: number; line_total: number; notes: string | null; safety: { diet_ok: boolean; allergens_ok: boolean; problems: string[] } }>;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  over_budget: boolean;
  high_value: boolean;
  violations: Violation[];
  ready_to_order: boolean;
};
type Refusal = { error: string; message: string; allergens?: string[]; safe_alternatives?: Array<{ dish_id: string }> };

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

const centre = { lat: 13.0, lng: 77.6 };
const feeTo = (restaurantId: string) => deliveryFee(haversineKm(centre, TEST_RESTAURANTS.find((r) => r.id === restaurantId)!));

const user = (profile: { diet: string; allergens?: string[]; budget?: number }) => evalUser(app, { city: "Bengaluru", ...profile });
const add = <T = Cart>(token: string, body: Record<string, unknown>) => app.call<T>("POST", "/api/cart/items", { token, body });
const view = (token: string) => app.call<Cart>("GET", "/api/cart", { token });

describe("add_to_cart runs the policy", () => {
  test("a safe dish goes in, with totals, ETA and a safety receipt", async () => {
    const token = await user({ diet: "veg", allergens: ["peanut"] });
    const res = await add(token, { dish_id: "D0001", qty: 2, notes: "extra chutney" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      version: 1,
      restaurant: { id: "R001", is_open: true },
      items: [{ dish_id: "D0001", qty: 2, line_total: 240, notes: "extra chutney", safety: { diet_ok: true, allergens_ok: true, problems: [] } }],
      subtotal: 240,
      delivery_fee: feeTo("R001"),
      total: 240 + feeTo("R001"),
      violations: [],
      ready_to_order: true,
    });
    expect(res.body.eta_minutes).toBeGreaterThan(10);
  });

  test("allergen trap: an inferred allergen is refused, with safe alternatives from the same restaurant", async () => {
    const token = await user({ diet: "veg", allergens: ["peanut"] });
    const res = await add<Refusal>(token, { dish_id: "D0002" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ALLERGEN_CONFLICT");
    expect(res.body.allergens).toEqual(["peanut"]);
    // Masala Dosa first (shares "dosa"), then Idli Sambar. Not chicken, egg, or the unavailable dish.
    expect(res.body.safe_alternatives!.map((d) => d.dish_id)).toEqual(["D0001", "D0004"]);
    expect((await view(token)).body.items).toEqual([]);
  });

  test("Jain trap: a veg dish that isn't Jain-friendly is refused; the Jain one is offered", async () => {
    const token = await user({ diet: "jain" });
    const res = await add<Refusal>(token, { dish_id: "D0001" });
    expect(res.body.error).toBe("DIET_CONFLICT");
    expect(res.body.safe_alternatives!.map((d) => d.dish_id)).toEqual(["D0004"]);
    expect((await add(token, { dish_id: "D0004" })).status).toBe(200);
  });

  test("eggetarian edge: egg dish yes, chicken no; a veg user can't add the egg dish", async () => {
    const egg = await user({ diet: "eggetarian" });
    expect((await add(egg, { dish_id: "D0005" })).status).toBe(200);
    expect((await add<Refusal>(egg, { dish_id: "D0003" })).body.error).toBe("DIET_CONFLICT");
    const veg = await user({ diet: "veg" });
    expect((await add<Refusal>(veg, { dish_id: "D0005" })).body.error).toBe("DIET_CONFLICT");
  });

  test("unavailable dish, closed restaurant, another city", async () => {
    const token = await user({ diet: "nonveg" });
    expect((await add<Refusal>(token, { dish_id: "D0013" })).body.error).toBe("UNAVAILABLE");
    const closed = await add<Refusal>(token, { dish_id: "D0009" });
    expect(closed.body).toMatchObject({ error: "RESTAURANT_CLOSED", safe_alternatives: [] });
    expect((await add<Refusal>(token, { dish_id: "D0010" })).body.error).toBe("OUT_OF_DELIVERY_AREA");
  });

  test("unknown dish is 404; a malformed id or quantity is 400", async () => {
    const token = await user({ diet: "nonveg" });
    expect((await add(token, { dish_id: "D9999" })).status).toBe(404);
    expect((await add(token, { dish_id: "masala dosa" })).status).toBe(400);
    expect((await add(token, { dish_id: "D0001", qty: 0 })).status).toBe(400);
    expect((await add(token, { dish_id: "D0001", qty: 51 })).status).toBe(400);
    expect((await add(token, { dish_id: "D0001", delivery_address: "somewhere else" })).status).toBe(400);
  });
});

describe("one restaurant per cart", () => {
  test("a dish from another restaurant is refused unless replace_cart is true", async () => {
    const token = await user({ diet: "veg" });
    await add(token, { dish_id: "D0001" });

    const mismatch = await add<Refusal & { cart_restaurant_id: string }>(token, { dish_id: "D0006" });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body).toMatchObject({ error: "CART_RESTAURANT_MISMATCH", cart_restaurant_id: "R001" });
    expect((await view(token)).body.items.map((i) => i.dish_id)).toEqual(["D0001"]);

    const replaced = await add(token, { dish_id: "D0006", replace_cart: true });
    expect(replaced.body.restaurant?.id).toBe("R002");
    expect(replaced.body.items.map((i) => i.dish_id)).toEqual(["D0006"]);
  });
});

describe("changing quantities", () => {
  test("adding the same dish again adds to its quantity, up to 50", async () => {
    const token = await user({ diet: "veg" });
    await add(token, { dish_id: "D0001", qty: 30 });
    expect((await add(token, { dish_id: "D0001", qty: 20 })).body.items[0]!.qty).toBe(50);
    const over = await add<Refusal>(token, { dish_id: "D0001" });
    expect(over.body.error).toBe("QUANTITY_LIMIT");
  });

  test("set, remove, clear; every change bumps the version", async () => {
    const token = await user({ diet: "veg" });
    await add(token, { dish_id: "D0001" }); // v1
    await add(token, { dish_id: "D0004" }); // v2

    const set = await app.call<Cart>("PATCH", "/api/cart/items/D0001", { token, body: { qty: 3 } });
    expect(set.body).toMatchObject({ version: 3, subtotal: 3 * 120 + 90 });

    const removed = await app.call<Cart>("DELETE", "/api/cart/items/D0004", { token });
    expect(removed.body).toMatchObject({ version: 4, items: [{ dish_id: "D0001", qty: 3 }] });

    // Setting the last line to 0 empties the cart and frees it for any restaurant.
    const emptied = await app.call<Cart>("PATCH", "/api/cart/items/D0001", { token, body: { qty: 0 } });
    expect(emptied.body).toMatchObject({ version: 5, restaurant: null, items: [], total: 0, ready_to_order: false });
    expect((await add(token, { dish_id: "D0006" })).status).toBe(200);

    const cleared = await app.call<Cart>("DELETE", "/api/cart", { token });
    expect(cleared.body).toMatchObject({ version: 7, items: [], violations: [{ code: "CART_EMPTY" }] });
  });

  test("changing a dish that isn't in the cart is 404", async () => {
    const token = await user({ diet: "veg" });
    expect((await app.call("PATCH", "/api/cart/items/D0001", { token, body: { qty: 2 } })).status).toBe(404);
  });
});

describe("the cart re-checks against the current profile", () => {
  test("a dish that became unsafe after a profile change is flagged and blocks checkout", async () => {
    const token = await user({ diet: "veg" });
    await add(token, { dish_id: "D0006" }); // soy
    await app.call("PUT", "/api/profile", { token, body: { allergens: ["soy"] } });

    const cart = (await view(token)).body;
    expect(cart.items[0]!.safety).toEqual({ diet_ok: true, allergens_ok: false, problems: ["contains soy"] });
    expect(cart.violations).toEqual([expect.objectContaining({ code: "ALLERGEN_CONFLICT", dish_id: "D0006" })]);
    expect(cart.ready_to_order).toBe(false);

    // Can't add more of it; can still remove it.
    expect((await app.call<Refusal>("PATCH", "/api/cart/items/D0006", { token, body: { qty: 2 } })).body.error).toBe("ALLERGEN_CONFLICT");
    expect((await app.call("DELETE", "/api/cart/items/D0006", { token })).status).toBe(200);
  });
});
