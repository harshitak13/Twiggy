import type { Allergen, Diet, VegType } from "@twiggy/shared";

// The single answer to "may this user eat this dish?". Search, menus and the cart all call it,
// so the rule can't drift between them. It returns reasons, not a boolean, so every refusal
// can be explained ("contains peanut") instead of a dish silently vanishing.

export type DishFacts = { vegType: VegType; jainFriendly: boolean; allergens: readonly Allergen[] };

export type EatingRules = {
  diet: Diet;
  allergens: readonly Allergen[];
  // Stricter-only extras from a search ("veg", "jain" in the query). They can never loosen the profile.
  vegOnly?: boolean;
  jainOnly?: boolean;
};

/**
 * The rule itself, split by kind: diet reasons ("not veg", "not Jain") and the user's allergens
 * found in the dish. The policy engine needs the split to choose DIET_CONFLICT or ALLERGEN_CONFLICT.
 * Both empty = the user may eat it.
 */
export function dishConflicts(dish: DishFacts, rules: EatingRules): { diet: string[]; allergens: Allergen[] } {
  const diet: string[] = [];

  const needsVeg = rules.diet === "veg" || rules.diet === "jain" || rules.vegOnly === true;
  const needsJain = rules.diet === "jain" || rules.jainOnly === true;

  if (needsVeg && dish.vegType !== "veg") {
    diet.push(dish.vegType === "egg" ? "contains egg (not veg)" : "not veg");
  } else if (rules.diet === "eggetarian" && dish.vegType === "nonveg") {
    diet.push("not veg");
  }
  if (needsJain && !dish.jainFriendly) diet.push("not Jain");

  const allergens = rules.allergens.filter((allergen) => dish.allergens.includes(allergen));
  return { diet, allergens };
}

/** The same rule as one list of readable reasons. Empty list = the user may eat it. */
export function dishViolations(dish: DishFacts, rules: EatingRules): string[] {
  const { diet, allergens } = dishConflicts(dish, rules);
  return [...diet, ...allergens.map((allergen) => `contains ${allergen}`)];
}

/** "12 hidden: 8 contain peanut, 5 not veg" (one dish can count under several reasons). */
export function summariseViolations(allReasons: string[][]): string | null {
  const hidden = allReasons.filter((r) => r.length > 0);
  if (hidden.length === 0) return null;
  const counts = new Map<string, number>();
  for (const reasons of hidden) for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} ${reason}`);
  return `${hidden.length} hidden: ${parts.join(", ")}`;
}
