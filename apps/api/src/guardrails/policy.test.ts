import { describe, expect, test } from "vitest";
import { HIGH_VALUE_THRESHOLD, checkCart, checkDish, type PolicyDish, type PolicyProfile, type PolicyRestaurant } from "./policy.js";

const NOON = new Date("2026-12-23T12:00:00+05:30");
const NIGHT = new Date("2026-12-23T23:30:00+05:30");

const restaurant: PolicyRestaurant = {
  id: "R001",
  name: "Dosa Place",
  city: "Bengaluru",
  isActive: true,
  opensAtMinute: 600, // 10:00
  closesAtMinute: 1380, // 23:00
};

const dish = (overrides: Partial<PolicyDish> = {}): PolicyDish => ({
  id: "D0001",
  name: "Masala Dosa",
  price: 120,
  vegType: "veg",
  jainFriendly: false,
  allergens: [],
  isAvailable: true,
  ...overrides,
});

const profile = (overrides: Partial<PolicyProfile> = {}): PolicyProfile => ({
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  defaultBudget: null,
  ...overrides,
});

describe("checkDish", () => {
  test("a safe dish at an open restaurant in the user's city is ok", () => {
    expect(checkDish(profile(), dish(), restaurant, NOON)).toEqual({ ok: true });
  });

  test("allergen trap: an allergen our seed inferred from the name blocks the dish like a declared one", () => {
    // Groundnut Chutney Dosa: the dataset declared nothing; the seed inferred peanut (DECISIONS.md D2).
    // The `allergens` column already holds declared ∪ inferred, which is what the policy reads.
    const groundnut = dish({ id: "D0002", name: "Groundnut Chutney Dosa", allergens: ["peanut"] });
    expect(checkDish(profile({ allergens: ["peanut"] }), groundnut, restaurant, NOON)).toEqual({
      ok: false,
      code: "ALLERGEN_CONFLICT",
      detail: "Groundnut Chutney Dosa contains peanut, which the user is allergic to.",
      allergens: ["peanut"],
    });
  });

  test("Jain trap: a veg dish that isn't Jain-friendly is a diet conflict for a Jain user", () => {
    const result = checkDish(profile({ diet: "jain" }), dish({ name: "Aloo Paratha" }), restaurant, NOON);
    expect(result).toMatchObject({ ok: false, code: "DIET_CONFLICT" });
    expect(checkDish(profile({ diet: "jain" }), dish({ jainFriendly: true }), restaurant, NOON).ok).toBe(true);
  });

  test("eggetarian edge: egg is fine, meat is not; and a veg user can't have egg", () => {
    const egg = dish({ name: "Egg Dosa", vegType: "egg" });
    const chicken = dish({ name: "Chicken Dosa", vegType: "nonveg" });
    expect(checkDish(profile({ diet: "eggetarian" }), egg, restaurant, NOON).ok).toBe(true);
    expect(checkDish(profile({ diet: "eggetarian" }), chicken, restaurant, NOON)).toMatchObject({ code: "DIET_CONFLICT" });
    expect(checkDish(profile({ diet: "veg" }), egg, restaurant, NOON)).toMatchObject({
      code: "DIET_CONFLICT",
      detail: expect.stringContaining("contains egg"),
    });
    expect(checkDish(profile({ diet: "nonveg" }), chicken, restaurant, NOON).ok).toBe(true);
  });

  test("an allergen is reported before a diet conflict, because it's the health risk", () => {
    const peanutChicken = dish({ vegType: "nonveg", allergens: ["peanut"] });
    expect(checkDish(profile({ allergens: ["peanut"] }), peanutChicken, restaurant, NOON)).toMatchObject({
      code: "ALLERGEN_CONFLICT",
    });
  });

  test("safety problems outrank 'not right now' problems", () => {
    const unsafeAndUnavailable = dish({ allergens: ["dairy"], isAvailable: false });
    expect(checkDish(profile({ allergens: ["dairy"] }), unsafeAndUnavailable, restaurant, NIGHT)).toMatchObject({
      code: "ALLERGEN_CONFLICT",
    });
  });

  test("unavailable dish, other city, closed restaurant", () => {
    expect(checkDish(profile(), dish({ isAvailable: false }), restaurant, NOON)).toMatchObject({ code: "UNAVAILABLE" });
    expect(checkDish(profile({ city: "Pune" }), dish(), restaurant, NOON)).toMatchObject({ code: "OUT_OF_DELIVERY_AREA" });
    expect(checkDish(profile(), dish(), restaurant, NIGHT)).toMatchObject({ code: "RESTAURANT_CLOSED" });
    expect(checkDish(profile(), dish(), { ...restaurant, isActive: false }, NOON)).toMatchObject({
      code: "RESTAURANT_CLOSED",
    });
  });
});

describe("checkCart", () => {
  const cart = (lines: Array<{ dish: PolicyDish; qty: number }>, deliveryFee = 40) => ({ restaurant, lines, deliveryFee });

  test("totals include the delivery fee", () => {
    const result = checkCart(profile(), cart([{ dish: dish({ price: 120 }), qty: 2 }]), NOON);
    expect(result).toEqual({
      ok: true,
      violations: [],
      budget: { subtotal: 240, delivery_fee: 40, total: 280, budget: null, over_budget: false, high_value: false },
    });
  });

  test("an empty cart can't be ordered and costs nothing", () => {
    const result = checkCart(profile(), { restaurant: null, lines: [], deliveryFee: 40 }, NOON);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["CART_EMPTY"]);
    expect(result.budget.total).toBe(0);
  });

  test("a closed restaurant is reported once, and each unsafe line names its dish", () => {
    const lines = [
      { dish: dish({ id: "D0001" }), qty: 1 },
      { dish: dish({ id: "D0002", allergens: ["peanut"] }), qty: 1 },
      { dish: dish({ id: "D0003", vegType: "nonveg" }), qty: 1 },
    ];
    const result = checkCart(profile({ allergens: ["peanut"] }), cart(lines), NIGHT);
    expect(result.violations.map((v) => [v.code, v.dish_id])).toEqual([
      ["RESTAURANT_CLOSED", undefined],
      ["ALLERGEN_CONFLICT", "D0002"],
      ["DIET_CONFLICT", "D0003"],
    ]);
  });

  test(`high_value starts strictly above ₹${HIGH_VALUE_THRESHOLD}, delivery fee included`, () => {
    const at = (subtotal: number, fee: number) =>
      checkCart(profile(), cart([{ dish: dish({ price: subtotal }), qty: 1 }], fee), NOON).budget.high_value;
    expect(at(1960, 40)).toBe(false); // exactly 2000
    expect(at(1961, 40)).toBe(true); // 2001: the dish alone is under 2000, the total isn't
  });

  test("over_budget compares the total with the profile budget; no budget, no flag", () => {
    const lines = [{ dish: dish({ price: 380 }), qty: 1 }];
    expect(checkCart(profile({ defaultBudget: 400 }), cart(lines, 20), NOON).budget.over_budget).toBe(false);
    expect(checkCart(profile({ defaultBudget: 400 }), cart(lines, 21), NOON).budget.over_budget).toBe(true);
    expect(checkCart(profile({ defaultBudget: null }), cart(lines, 5000), NOON).budget.over_budget).toBe(false);
  });

  test("budget flags never block on their own: they are acknowledged at place_order", () => {
    const result = checkCart(profile({ defaultBudget: 100 }), cart([{ dish: dish({ price: 900 }), qty: 3 }]), NOON);
    expect(result.ok).toBe(true);
    expect(result.budget).toMatchObject({ over_budget: true, high_value: true });
  });
});
