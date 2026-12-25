import type { UsualsOutput } from "@twiggy/shared";
import { describe, expect, it } from "vitest";
import { decide, wantsUsuals, type Slots } from "./intent";

const slots = (overrides: Partial<Slots> = {}): Slots => ({
  kind: "food_request", wants_usual: false, food: null, restaurant: null, budget: null, max_eta_minutes: null, cheap: false, fast: false,
  spice: null, quantity: null, people: null, contradiction: null, ...overrides,
});
const fresh = { justAskedQuestion: false, usuals: null };

const usuals = (overrides: Partial<UsualsOutput> = {}): UsualsOutput => ({
  orders_considered: 3,
  restaurants: [],
  dishes: [],
  removed_for_profile: [],
  suggestion: {
    restaurant_id: "R001",
    restaurant_name: "Chaat Hub 1",
    items: [{ dish_id: "D0001", name: "Pani Puri", qty: 2, price: 80, line_total: 160 }],
    subtotal: 160,
  },
  next_step: "",
  ...overrides,
});

describe("decide (ask-vs-act)", () => {
  it("asks once when there is no food signal and no order history", () => {
    expect(decide(slots(), fresh)).toEqual({ action: "ask", reason: "missing dish type" });
  });

  it("acts when there is a dish or a restaurant to go on", () => {
    expect(decide(slots({ food: "masala dosa" }), fresh).action).toBe("act");
    expect(decide(slots({ restaurant: "Chaat Hub 1" }), fresh).action).toBe("act");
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
    // (greeting is covered below: it can be answered with the usual)
    for (const kind of ["cart_edit", "confirmation", "order_status", "other"] as const) {
      expect(decide(slots({ kind }), fresh).action).toBe("act");
    }
  });
});

describe("the usual", () => {
  it("is looked up for 'the usual', a greeting, or a vague request, and not when food is named", () => {
    expect(wantsUsuals(slots({ wants_usual: true, kind: "other" }))).toBe(true);
    expect(wantsUsuals(slots({ kind: "greeting" }))).toBe(true);
    expect(wantsUsuals(slots({ food: "anything" }))).toBe(true);
    expect(wantsUsuals(slots({ food: "masala dosa" }))).toBe(false);
    expect(wantsUsuals(slots({ kind: "cart_edit" }))).toBe(false);
  });

  it("is offered as a question (nothing is added before a yes), on a vague request or a greeting", () => {
    const offer = { action: "ask", reason: "offer the usual from Chaat Hub 1", offersUsual: true };
    expect(decide(slots(), { ...fresh, usuals: usuals() })).toEqual(offer);
    expect(decide(slots({ kind: "greeting" }), { ...fresh, usuals: usuals() })).toEqual(offer);
    expect(decide(slots({ wants_usual: true, kind: "other" }), { ...fresh, usuals: usuals() })).toEqual(offer);
  });

  it("when there's no usual to offer, asks for a dish type and says why", () => {
    expect(decide(slots({ wants_usual: true }), { ...fresh, usuals: usuals({ orders_considered: 0, suggestion: null }) })).toEqual({
      action: "ask",
      reason: "no past orders yet; missing dish type",
    });
    expect(decide(slots({ wants_usual: true }), { ...fresh, usuals: usuals({ suggestion: null }) })).toEqual({
      action: "ask",
      reason: "the usual can't be ordered now; missing dish type",
    });
    expect(decide(slots({ kind: "greeting" }), fresh)).toEqual({ action: "ask", reason: "missing dish type" });
  });

  it("'my usual from Chaat Hub' with no usual to offer still acts on the named restaurant", () => {
    expect(decide(slots({ wants_usual: true, restaurant: "Chaat Hub 1" }), { ...fresh, usuals: usuals({ suggestion: null }) }).action).toBe("act");
  });

  it("the turn after the offer acts, whatever the reply", () => {
    expect(decide(slots({ kind: "confirmation" }), { justAskedQuestion: true, usuals: null }).action).toBe("act");
  });
});
