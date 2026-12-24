import type { CartOutput } from "@twiggy/shared";
import { describe, expect, it } from "vitest";
import { cartWarnings, safetyBadges } from "./receipt";

type Item = CartOutput["items"][number];

function item(overrides: Partial<Item> = {}): Item {
  return {
    dish_id: "D0001", name: "Paneer Tikka", price: 200, qty: 1, line_total: 200, notes: null,
    diet: "veg", allergens: ["dairy"], safety: { diet_ok: true, allergens_ok: true, problems: [] },
    ...overrides,
  };
}

function cart(overrides: Partial<CartOutput> = {}): CartOutput {
  return {
    version: 1, restaurant: null, items: [item()], checked_against: { diet: "veg", allergens: ["peanut"] },
    subtotal: 200, delivery_fee: 30, total: 230, budget: 500, over_budget: false, high_value: false,
    high_value_threshold: 2000, eta_minutes: 35, violations: [], ready_to_order: true, next_step: "",
    ...overrides,
  };
}

describe("safetyBadges", () => {
  it("shows the receipt the prompt asks for: ✓ Veg ✓ No peanut ✓ Within ₹500 budget", () => {
    expect(safetyBadges(cart())).toEqual([
      { ok: true, label: "Veg" },
      { ok: true, label: "No peanut" },
      { ok: true, label: "Within ₹500 budget" },
    ]);
  });

  it("turns red from the server's own verdicts", () => {
    const bad = cart({
      items: [item({ allergens: ["peanut"], safety: { diet_ok: false, allergens_ok: false, problems: ["x"] } })],
      over_budget: true,
    });
    expect(safetyBadges(bad).filter((b) => !b.ok).map((b) => b.label)).toEqual(["Veg", "No peanut", "Over ₹500 budget"]);
  });

  it("has no badges for an empty cart, no diet badge for nonveg and no budget badge without a budget", () => {
    expect(safetyBadges(cart({ items: [] }))).toEqual([]);
    expect(safetyBadges(cart({ checked_against: { diet: "nonveg", allergens: [] }, budget: null }))).toEqual([]);
  });
});

describe("cartWarnings", () => {
  it("warns about over-budget and high-value carts", () => {
    const warnings = cartWarnings(cart({ total: 2400, over_budget: true, high_value: true }));
    expect(warnings).toHaveLength(2);
    expect(warnings[1]).toContain("₹2000");
  });
});
