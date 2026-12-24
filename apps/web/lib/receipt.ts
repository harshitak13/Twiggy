import type { CartOutput } from "@twiggy/shared";

// The cart panel's "safety receipt": what the server checked this cart against, as badges.
// Derived only from the server's own verdicts (safety, violations, over_budget), never re-checked
// in the browser, so the UI can't disagree with what the guards will do at checkout.

export type Badge = { ok: boolean; label: string };

// No badge for nonveg: "✓ Non-veg" would claim a check that restricts nothing.
const DIET_LABEL: Record<string, string> = { veg: "Veg", jain: "Jain", eggetarian: "Eggetarian" };

export function safetyBadges(cart: CartOutput): Badge[] {
  if (cart.items.length === 0) return [];
  const badges: Badge[] = [];

  const { diet, allergens } = cart.checked_against;
  const dietLabel = DIET_LABEL[diet];
  if (dietLabel) badges.push({ ok: cart.items.every((i) => i.safety.diet_ok), label: dietLabel });
  for (const allergen of allergens) {
    const contains = cart.items.some((i) => i.allergens.includes(allergen));
    badges.push({ ok: !contains, label: `No ${allergen.replaceAll("_", " ")}` });
  }
  if (cart.budget !== null) {
    badges.push({
      ok: !cart.over_budget,
      label: cart.over_budget ? `Over ₹${cart.budget} budget` : `Within ₹${cart.budget} budget`,
    });
  }
  return badges;
}

export function cartWarnings(cart: CartOutput): string[] {
  const warnings = cart.violations.map((v) => v.detail);
  if (cart.over_budget && cart.budget !== null) {
    warnings.push(`₹${cart.total} is over your ₹${cart.budget} budget: Genie must ask you before ordering.`);
  }
  if (cart.high_value) {
    warnings.push(`Orders above ₹${cart.high_value_threshold} need an extra confirmation of the exact total.`);
  }
  return warnings;
}
