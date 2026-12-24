import { describe, expect, it } from "vitest";
import { decide, type Slots } from "./intent";

const slots = (overrides: Partial<Slots> = {}): Slots => ({
  kind: "food_request", food: null, restaurant: null, budget: null, max_eta_minutes: null,
  spice: null, quantity: null, people: null, contradiction: null, ...overrides,
});
const fresh = { justAskedQuestion: false, hasOrderHistory: false };

describe("decide (ask-vs-act)", () => {
  it("asks once when there is no food signal and no order history", () => {
    expect(decide(slots(), fresh)).toEqual({ action: "ask", reason: "missing dish type" });
  });

  it("acts when there is a dish, a restaurant, or past orders to go on", () => {
    expect(decide(slots({ food: "masala dosa" }), fresh).action).toBe("act");
    expect(decide(slots({ restaurant: "Chaat Hub 1" }), fresh).action).toBe("act");
    expect(decide(slots(), { ...fresh, hasOrderHistory: true }).action).toBe("act");
  });

  it("treats vague words as no food signal (small models put them in the slot)", () => {
    expect(decide(slots({ food: "anything" }), fresh).action).toBe("ask");
    expect(decide(slots({ food: "kuch bhi" }), fresh).action).toBe("ask");
    expect(decide(slots({ food: "something spicy" }), fresh).action).toBe("act");
  });

  it("asks about a contradiction", () => {
    expect(decide(slots({ food: "veg chicken biryani", contradiction: "chicken is not veg" }), fresh)).toEqual({
      action: "ask",
      reason: "contradictory request: chicken is not veg",
    });
  });

  it("never asks twice in a row, even if the answer is still vague", () => {
    expect(decide(slots({ contradiction: "x" }), { ...fresh, justAskedQuestion: true }).action).toBe("act");
    expect(decide(slots(), { ...fresh, justAskedQuestion: true }).action).toBe("act");
  });

  it("doesn't ask on cart edits, confirmations or tracking", () => {
    for (const kind of ["cart_edit", "confirmation", "order_status", "other"] as const) {
      expect(decide(slots({ kind }), fresh).action).toBe("act");
    }
  });
});
