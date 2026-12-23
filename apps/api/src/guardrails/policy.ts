import type { Allergen, Diet, ErrorCode } from "@twiggy/shared";
import { isOpen, type OpeningHours } from "../domain/hours.js";
import { dishConflicts, type DishFacts } from "./eligibility.js";

// The policy engine: may this user order this dish, or this cart, right now?
// Pure functions (no database, no real clock), called by the cart and checkout services, so every
// path (REST, MCP, Genie) gets the same answer. Callers pass `now` in.
//
// Order of checks in checkDish: safety first (allergens, then diet), then "can't right now"
// (unavailable, out of area, closed). When several apply, the caller hears the one that matters
// most and that no retry will fix.

/** Orders with a total above this need the user's explicit second "yes" (DATASET_NOTES.md §8.9). */
export const HIGH_VALUE_THRESHOLD = 2000;

export type PolicyProfile = {
  diet: Diet;
  allergens: readonly Allergen[];
  city: string;
  // The user's own budget. A warning that needs acknowledging, not a hard cap (DECISIONS.md D19).
  defaultBudget: number | null;
};
export type PolicyRestaurant = OpeningHours & { id: string; name: string; city: string };
export type PolicyDish = DishFacts & { id: string; name: string; price: number; isAvailable: boolean };

type DishRefusalCode = Extract<
  ErrorCode,
  "ALLERGEN_CONFLICT" | "DIET_CONFLICT" | "UNAVAILABLE" | "OUT_OF_DELIVERY_AREA" | "RESTAURANT_CLOSED"
>;
type Refusal = { code: DishRefusalCode; detail: string; allergens?: Allergen[] };

export type DishCheck = { ok: true } | ({ ok: false } & Refusal);

/** Problems with the dish itself, wherever and whenever it is ordered. */
function dishProblem(profile: PolicyProfile, dish: PolicyDish): Refusal | null {
  // Only the profile is used here: nothing a caller sends can loosen it (DECISIONS.md D16).
  const conflicts = dishConflicts(dish, { diet: profile.diet, allergens: profile.allergens });
  if (conflicts.allergens.length > 0) {
    return {
      code: "ALLERGEN_CONFLICT",
      detail: `${dish.name} contains ${conflicts.allergens.join(", ")}, which the user is allergic to.`,
      allergens: conflicts.allergens,
    };
  }
  if (conflicts.diet.length > 0) {
    return {
      code: "DIET_CONFLICT",
      detail: `${dish.name} doesn't fit the user's ${profile.diet} diet (${conflicts.diet.join(", ")}).`,
    };
  }
  if (!dish.isAvailable) {
    return { code: "UNAVAILABLE", detail: `${dish.name} is not available right now.` };
  }
  return null;
}

/** Problems with ordering from this restaurant now. */
function restaurantProblem(profile: PolicyProfile, restaurant: PolicyRestaurant, now: Date): Refusal | null {
  if (restaurant.city !== profile.city) {
    return {
      code: "OUT_OF_DELIVERY_AREA",
      detail: `${restaurant.name} is in ${restaurant.city} and can't deliver to the user in ${profile.city}.`,
    };
  }
  if (!isOpen(restaurant, now)) {
    return { code: "RESTAURANT_CLOSED", detail: `${restaurant.name} is closed now and can't take orders.` };
  }
  return null;
}

export function checkDish(profile: PolicyProfile, dish: PolicyDish, restaurant: PolicyRestaurant, now: Date): DishCheck {
  const problem = dishProblem(profile, dish) ?? restaurantProblem(profile, restaurant, now);
  return problem ? { ok: false, ...problem } : { ok: true };
}

// ---------------------------------------------------------------------------------------------

export type PolicyCart = {
  restaurant: PolicyRestaurant | null;
  lines: Array<{ dish: PolicyDish; qty: number }>;
  deliveryFee: number;
};

// snake_case: these two shapes go to the client as they are.
export type CartViolation = { code: ErrorCode; detail: string; dish_id?: string; allergens?: Allergen[] };
export type BudgetStatus = {
  subtotal: number;
  delivery_fee: number;
  total: number;
  budget: number | null;
  over_budget: boolean;
  high_value: boolean;
};

export type CartCheck = { ok: boolean; violations: CartViolation[]; budget: BudgetStatus };

/**
 * Everything that would stop this cart being ordered, plus what it costs. An empty `violations`
 * list means it may be ordered; the budget flags don't block, they demand an acknowledgement
 * (enforced in place_order).
 */
export function checkCart(profile: PolicyProfile, cart: PolicyCart, now: Date): CartCheck {
  const violations: CartViolation[] = [];

  if (cart.restaurant === null || cart.lines.length === 0) {
    violations.push({ code: "CART_EMPTY", detail: "The cart is empty." });
  } else {
    // Restaurant problems apply to the whole cart: report them once, not once per line.
    const restaurant = restaurantProblem(profile, cart.restaurant, now);
    if (restaurant) violations.push({ code: restaurant.code, detail: restaurant.detail });
    for (const { dish } of cart.lines) {
      const problem = dishProblem(profile, dish);
      if (problem) violations.push({ ...problem, dish_id: dish.id });
    }
  }

  const subtotal = cart.lines.reduce((sum, line) => sum + line.dish.price * line.qty, 0);
  // No fee on an empty cart, so it shows ₹0 rather than a delivery charge for nothing.
  const deliveryFee = cart.lines.length > 0 ? cart.deliveryFee : 0;
  const total = subtotal + deliveryFee;

  return {
    ok: violations.length === 0,
    violations,
    budget: {
      subtotal,
      delivery_fee: deliveryFee,
      total,
      budget: profile.defaultBudget,
      // The budget and the ₹2000 rule both apply to the total the user pays, delivery included
      // (DATASET_NOTES.md §8.9 and §8.10).
      over_budget: profile.defaultBudget !== null && total > profile.defaultBudget,
      high_value: total > HIGH_VALUE_THRESHOLD,
    },
  };
}
