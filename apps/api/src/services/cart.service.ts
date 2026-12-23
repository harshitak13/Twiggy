import { and, eq, ne, sql } from "drizzle-orm";
import { MAX_QTY_PER_ITEM, type AddToCartInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { cartItems, carts, dishes, restaurants } from "../db/schema.js";
import { notFound, refuse } from "../http/errors.js";
import { cartEtaMinutes, haversineKm } from "../domain/eta.js";
import { deliveryFee } from "../domain/fees.js";
import { isOpen } from "../domain/hours.js";
import { dishConflicts, dishViolations } from "../guardrails/eligibility.js";
import { HIGH_VALUE_THRESHOLD, checkCart, checkDish, type CartCheck } from "../guardrails/policy.js";
import { getProfile, type Profile } from "./profile.service.js";

// The cart: one per user, from one restaurant at a time. Every rule about what may go in it
// comes from guardrails/policy.ts; this file only loads rows, calls the policy, and writes.
//
// Every write runs in a transaction that first locks the user's cart row (SELECT ... FOR UPDATE),
// so two requests from the same user (say, an add and a place_order) take turns instead of
// interleaving. Every write bumps carts.version so a client can tell the cart changed.

type CartRow = typeof carts.$inferSelect;
type DishRow = typeof dishes.$inferSelect;
type RestaurantRow = typeof restaurants.$inferSelect;
type CartLine = { qty: number; notes: string | null; dish: DishRow };

export type CartState = { cart: CartRow | null; restaurant: RestaurantRow | null; lines: CartLine[] };

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

/** The user's cart with its dishes and restaurant. A user who never added anything has no cart row. */
export async function loadCart(db: Db, userId: string): Promise<CartState> {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return { cart: null, restaurant: null, lines: [] };

  const lines = await db
    .select({ qty: cartItems.qty, notes: cartItems.notes, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(dishes.id);

  const [restaurant] = cart.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId))
    : [];
  return { cart, restaurant: restaurant ?? null, lines };
}

/** Runs the policy on a loaded cart and adds money, ETA and the per-item safety receipt. */
export function describeCart(profile: Profile, state: CartState, now: Date) {
  const { restaurant, lines } = state;
  const distanceKm = restaurant ? haversineKm({ lat: profile.lat, lng: profile.lng }, restaurant) : 0;

  const check: CartCheck = checkCart(
    profile,
    { restaurant, lines: lines.map((l) => ({ dish: l.dish, qty: l.qty })), deliveryFee: deliveryFee(distanceKm) },
    now,
  );

  const items = lines.map(({ dish, qty, notes }) => {
    const conflicts = dishConflicts(dish, { diet: profile.diet, allergens: profile.allergens });
    return {
      dish_id: dish.id,
      name: dish.name,
      price: dish.price,
      qty,
      line_total: dish.price * qty,
      notes,
      diet: dish.vegType,
      allergens: dish.allergens,
      // What we checked this line against, so the user can see why it's safe, not just that it is.
      safety: {
        diet_ok: conflicts.diet.length === 0,
        allergens_ok: conflicts.allergens.length === 0,
        problems: dishViolations(dish, { diet: profile.diet, allergens: profile.allergens }),
      },
    };
  });

  return {
    check,
    json: {
      version: state.cart?.version ?? 0,
      restaurant: restaurant && {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        is_open: isOpen(restaurant, now),
        deliverable: restaurant.city === profile.city,
        distance_km: Math.round(distanceKm * 10) / 10,
      },
      items,
      checked_against: { diet: profile.diet, allergens: profile.allergens },
      ...check.budget,
      high_value_threshold: HIGH_VALUE_THRESHOLD,
      eta_minutes: lines.length > 0 ? cartEtaMinutes(lines.map((l) => l.dish.prepTimeMin), distanceKm) : null,
      violations: check.violations,
      ready_to_order: check.ok,
      next_step: nextStep(check),
    },
  };
}

function nextStep(check: CartCheck): string {
  if (check.violations.some((v) => v.code === "CART_EMPTY")) return "The cart is empty. Add dishes with add_to_cart.";
  if (!check.ok) return "This cart can't be ordered as it is. Fix the violations listed, then call preview_order.";
  return "Call preview_order to show the user the final summary and get a confirmation_id.";
}

export async function viewCart(db: Db, userId: string, now: Date) {
  const profile = await getProfile(db, userId);
  return describeCart(profile, await loadCart(db, userId), now).json;
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

/** The user's cart row, created if missing, locked until the transaction ends. */
export async function lockCart(tx: Db, userId: string): Promise<CartRow> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  if (!cart) throw new Error("Cart row missing right after insert");
  return cart;
}

/** Records a change. restaurantId is null exactly when the cart is now empty. */
export async function bumpCart(tx: Db, cartId: string, restaurantId: string | null, now: Date): Promise<void> {
  await tx
    .update(carts)
    .set({ restaurantId, version: sql`${carts.version} + 1`, updatedAt: now })
    .where(eq(carts.id, cartId));
}

async function findDish(db: Db, dishId: string): Promise<{ dish: DishRow; restaurant: RestaurantRow }> {
  const [row] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId));
  if (!row) throw notFound("Dish");
  return row;
}

/**
 * Up to 3 dishes from the same restaurant that this user may order, most similar first:
 * shares a word with the refused dish's name ("Dosa"), then closest spice, then closest price.
 * Same restaurant means same cuisine (the dataset has one cuisine per restaurant).
 */
async function safeAlternatives(db: Db, profile: Profile, refused: DishRow, restaurant: RestaurantRow, now: Date) {
  const menu = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.restaurantId, restaurant.id), ne(dishes.id, refused.id)));

  const words = (name: string) => new Set(name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
  const refusedWords = words(refused.name);
  const sharedWords = (dish: DishRow) => [...words(dish.name)].filter((w) => refusedWords.has(w)).length;

  const safe = menu
    .filter((dish) => checkDish(profile, dish, restaurant, now).ok)
    .sort(
      (a, b) =>
        sharedWords(b) - sharedWords(a) ||
        Math.abs(a.spiceLevel - refused.spiceLevel) - Math.abs(b.spiceLevel - refused.spiceLevel) ||
        Math.abs(a.price - refused.price) - Math.abs(b.price - refused.price) ||
        a.id.localeCompare(b.id),
    );
  // Same-name dishes at different prices are common: suggest each name once.
  const distinct = safe.filter((dish, i) => safe.findIndex((other) => other.name === dish.name) === i);
  return distinct.slice(0, 3).map((dish) => ({
    dish_id: dish.id,
    name: dish.name,
    price: dish.price,
    spice_level: dish.spiceLevel,
    diet: dish.vegType,
    allergens: dish.allergens,
  }));
}

export async function addToCart(db: Db, userId: string, input: AddToCartInput, now: Date) {
  const profile = await getProfile(db, userId);
  const { dish, restaurant } = await findDish(db, input.dish_id);

  const check = checkDish(profile, dish, restaurant, now);
  if (!check.ok) {
    // Alternatives only help when the restaurant itself can take the order.
    const canSuggest = check.code !== "RESTAURANT_CLOSED" && check.code !== "OUT_OF_DELIVERY_AREA";
    throw refuse(check.code, check.detail, {
      dish_id: dish.id,
      ...(check.allergens && { allergens: check.allergens }),
      safe_alternatives: canSuggest ? await safeAlternatives(db, profile, dish, restaurant, now) : [],
    });
  }

  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    let current = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));

    if (current.length > 0 && cart.restaurantId !== null && cart.restaurantId !== restaurant.id) {
      if (!input.replace_cart) {
        const [other] = await tx.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, cart.restaurantId));
        throw refuse(
          "CART_RESTAURANT_MISMATCH",
          `The cart holds dishes from ${other?.name ?? "another restaurant"}, and a cart can only hold one restaurant. ` +
            "Ask the user, then call add_to_cart again with replace_cart: true to empty the cart and start a new one.",
          { cart_restaurant_id: cart.restaurantId },
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      current = [];
    }

    const existing = current.find((item) => item.dishId === dish.id);
    const qty = (existing?.qty ?? 0) + input.qty;
    if (qty > MAX_QTY_PER_ITEM) {
      throw refuse("QUANTITY_LIMIT", `At most ${MAX_QTY_PER_ITEM} of one dish per order (the cart already has ${existing?.qty ?? 0}).`);
    }

    await tx
      .insert(cartItems)
      .values({ cartId: cart.id, dishId: dish.id, qty, notes: input.notes ?? null })
      .onConflictDoUpdate({
        target: [cartItems.cartId, cartItems.dishId],
        set: { qty, notes: input.notes ?? existing?.notes ?? null },
      });
    await bumpCart(tx, cart.id, restaurant.id, now);
  });

  return viewCart(db, userId, now);
}

/** Sets a line's quantity; 0 removes it. */
export async function updateCartItem(db: Db, userId: string, dishId: string, qty: number, now: Date) {
  const profile = await getProfile(db, userId);

  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const [item] = await tx
      .select({ qty: cartItems.qty, dish: dishes, restaurant: restaurants })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
    if (!item) throw notFound("Cart item");

    if (qty === 0) {
      await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
      const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(cartItems).where(eq(cartItems.cartId, cart.id));
      await bumpCart(tx, cart.id, (left?.n ?? 0) > 0 ? cart.restaurantId : null, now);
      return;
    }

    // Removing is always allowed; asking for more re-runs the policy, because the profile or the
    // restaurant may have changed since the dish was added.
    if (qty > item.qty) {
      const check = checkDish(profile, item.dish, item.restaurant, now);
      if (!check.ok) throw refuse(check.code, check.detail, { dish_id: dishId });
    }
    await tx.update(cartItems).set({ qty }).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
    await bumpCart(tx, cart.id, cart.restaurantId, now);
  });

  return viewCart(db, userId, now);
}

export async function clearCart(db: Db, userId: string, now: Date) {
  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await bumpCart(tx, cart.id, null, now);
  });
  return viewCart(db, userId, now);
}
