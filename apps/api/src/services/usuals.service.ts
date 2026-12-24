import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { UsualsOutput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { dishes, orders, restaurants } from "../db/schema.js";
import { isOpen, toISTString } from "../domain/hours.js";
import { rankUsuals, type PastOrder } from "../domain/usuals.js";
import { checkDish } from "../guardrails/policy.js";
import { getProfile } from "./profile.service.js";

// "The usual": the user's favourite restaurants and dishes from their own order history, re-checked
// against the profile as it is TODAY. A dish they used to order but that now breaks their diet or
// allergies is never offered; it's listed in removed_for_profile so the caller can say why it's gone.

// Enough history to find habits; older orders weigh almost nothing anyway (domain/usuals.ts).
const HISTORY_LIMIT = 50;
const TOP_RESTAURANTS = 3;
const TOP_DISHES = 5;
const SUGGESTION_ITEMS = 3;

export async function getUsuals(db: Db, userId: string, now: Date): Promise<UsualsOutput> {
  const profile = await getProfile(db, userId);

  // A cancelled order says nothing about what the user likes, so it doesn't count.
  const rows = await db
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.userId, userId), isNull(orders.statusOverride)))
    .orderBy(desc(orders.placedAt))
    .limit(HISTORY_LIMIT);

  const history: PastOrder[] = rows.map(({ order, restaurantName }) => ({
    restaurantId: order.restaurantId,
    restaurantName,
    placedAt: order.placedAt,
    items: order.items.map((item) => ({ dishId: item.dishId, name: item.name, qty: item.qty })),
  }));
  const ranked = rankUsuals(history, now);

  // Today's dish and restaurant rows: prices change, dishes sell out, and the profile may have too.
  const dishIds = ranked.dishes.map((d) => d.dishId);
  const current =
    dishIds.length === 0
      ? []
      : await db
          .select({ dish: dishes, restaurant: restaurants })
          .from(dishes)
          .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
          .where(inArray(dishes.id, dishIds));
  const currentById = new Map(current.map((row) => [row.dish.id, row]));
  const openById = new Map(current.map((row) => [row.restaurant.id, isOpen(row.restaurant, now)]));

  const safe: UsualsOutput["dishes"] = [];
  const removedForProfile: UsualsOutput["removed_for_profile"] = [];
  for (const usual of ranked.dishes) {
    const row = currentById.get(usual.dishId);
    if (!row) continue; // gone from the menu altogether
    // The same check add_to_cart runs (DECISIONS.md D17), with the profile as it is now.
    const check = checkDish(profile, row.dish, row.restaurant, now);
    if (!check.ok && (check.code === "ALLERGEN_CONFLICT" || check.code === "DIET_CONFLICT")) {
      removedForProfile.push({ dish_id: usual.dishId, name: row.dish.name, restaurant_name: row.restaurant.name, code: check.code, detail: check.detail });
      continue;
    }
    safe.push({
      dish_id: usual.dishId,
      name: row.dish.name,
      restaurant_id: row.restaurant.id,
      restaurant_name: row.restaurant.name,
      times_ordered: usual.timesOrdered,
      usual_qty: usual.usualQty,
      last_ordered_at: toISTString(usual.lastOrderedAt),
      price: row.dish.price,
      orderable_now: check.ok,
      not_orderable_reason: check.ok ? null : check.detail,
    });
  }

  // The suggestion: the best-ranked restaurant with at least one safe dish that can be ordered now.
  let suggestion: UsualsOutput["suggestion"] = null;
  for (const restaurant of ranked.restaurants) {
    const items = safe
      .filter((d) => d.restaurant_id === restaurant.restaurantId && d.orderable_now)
      .slice(0, SUGGESTION_ITEMS)
      .map((d) => ({ dish_id: d.dish_id, name: d.name, qty: d.usual_qty, price: d.price, line_total: d.price * d.usual_qty }));
    if (items.length > 0) {
      const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
      suggestion = { restaurant_id: restaurant.restaurantId, restaurant_name: restaurant.restaurantName, items, subtotal };
      break;
    }
  }

  return {
    orders_considered: history.length,
    restaurants: ranked.restaurants.slice(0, TOP_RESTAURANTS).map((r) => ({
      id: r.restaurantId,
      name: r.restaurantName,
      orders: r.orderCount,
      last_ordered_at: toISTString(r.lastOrderedAt),
      is_open: openById.get(r.restaurantId) ?? false,
    })),
    dishes: safe.slice(0, TOP_DISHES),
    removed_for_profile: removedForProfile,
    suggestion,
    next_step: nextStep(history.length, suggestion !== null, removedForProfile.length > 0),
  };
}

function nextStep(ordersConsidered: number, hasSuggestion: boolean, removedSome: boolean): string {
  const removed = removedSome ? " Tell the user which past dishes were left out and why (removed_for_profile)." : "";
  if (ordersConsidered === 0) return "No past orders yet. Ask what the user feels like, or search_restaurants.";
  if (!hasSuggestion) return `None of the user's usual dishes can be ordered right now.${removed} Offer to search for something else.`;
  return (
    `Offer the suggestion ("Your usual from <restaurant>: <dish> ×<qty>, ₹<subtotal>?") and wait for a yes. ` +
    `Then add_to_cart each item and preview_order as usual.${removed}`
  );
}
