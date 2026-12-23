import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { PlaceOrderInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { cartItems, confirmations, orders } from "../db/schema.js";
import { isUniqueViolation } from "../db/pgErrors.js";
import { refuse } from "../http/errors.js";
import { toISTString } from "../domain/hours.js";
import { CONFIRMATION_TTL_MS, cartHash, makeConfirmationId, parseConfirmationId, signatureMatches } from "../guardrails/confirmation.js";
import { HIGH_VALUE_THRESHOLD, type CartCheck } from "../guardrails/policy.js";
import { bumpCart, describeCart, loadCart, lockCart, type CartState } from "./cart.service.js";
import { getProfile, type Profile } from "./profile.service.js";
import { trackOrder } from "./order.service.js";

// The two-step checkout (DECISIONS.md D18):
//   preview_order: checks the cart, stores a confirmation, returns a signed confirmation_id.
//   place_order:   accepts only that id, re-checks everything, and turns the cart into an order.
// An LLM can't skip the preview, reuse a preview, or preview one cart and order another.

export type CheckoutSettings = { confirmationSecret: string; simSpeedup: number };

const hashOfCart = (restaurantId: string, state: CartState) =>
  cartHash(restaurantId, state.lines.map((line) => ({ dishId: line.dish.id, qty: line.qty })));

/** Turns a failed policy check into a refusal naming the first problem and listing all of them. */
function refuseCart(check: CartCheck) {
  const first = check.violations[0];
  return refuse(first?.code ?? "CART_EMPTY", `This cart can't be ordered. ${check.violations.map((v) => v.detail).join(" ")}`, {
    violations: check.violations,
  });
}

const deliverTo = (profile: Profile) => profile.addressLine ?? `${profile.city} (map pin ${profile.lat.toFixed(4)}, ${profile.lng.toFixed(4)})`;

// ---------------------------------------------------------------------------------------------
// preview_order
// ---------------------------------------------------------------------------------------------

export async function previewOrder(db: Db, userId: string, now: Date, settings: CheckoutSettings) {
  const profile = await getProfile(db, userId);
  const state = await loadCart(db, userId);
  const { check, json: summary } = describeCart(profile, state, now);
  if (!check.ok || state.restaurant === null) throw refuseCart(check);

  const rowId = randomUUID();
  const hash = hashOfCart(state.restaurant.id, state);
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  const { total, high_value: highValue, over_budget: overBudget } = check.budget;

  await db.insert(confirmations).values({
    id: rowId,
    userId,
    cartHash: hash,
    total,
    requiresHighValueAck: highValue,
    createdAt: now,
    expiresAt,
  });

  const instructions = [
    `Show the user this summary (items, total ₹${total}, delivery to ${deliverTo(profile)}) and ask them to confirm.`,
    "Only after they say yes, call place_order with this confirmation_id. It expires in 5 minutes and works once.",
  ];
  if (highValue) {
    instructions.push(
      `The total is above ₹${HIGH_VALUE_THRESHOLD}: ask the user to confirm this amount explicitly, ` +
        "then also pass acknowledge_high_value: true.",
    );
  }
  if (overBudget) {
    instructions.push(
      `The total is over the user's budget of ₹${profile.defaultBudget}: tell them, and only if they still want it, ` +
        "also pass acknowledge_over_budget: true.",
    );
  }

  return {
    confirmation_id: makeConfirmationId(settings.confirmationSecret, { userId, rowId, cartHash: hash, total, expiresAt }),
    expires_at: toISTString(expiresAt),
    requires_high_value_ack: highValue,
    requires_over_budget_ack: overBudget,
    deliver_to: deliverTo(profile),
    summary,
    instructions,
  };
}

// ---------------------------------------------------------------------------------------------
// place_order
// ---------------------------------------------------------------------------------------------

export async function placeOrder(db: Db, userId: string, input: PlaceOrderInput, now: Date, settings: CheckoutSettings) {
  // 1. There must be an id, shaped like one of ours.
  if (!input.confirmation_id) {
    throw refuse(
      "CONFIRMATION_REQUIRED",
      "place_order needs a confirmation_id. Call preview_order, show the user the summary, and pass its confirmation_id once they say yes.",
    );
  }
  const presented = parseConfirmationId(input.confirmation_id);
  // Forged, mistyped, another user's: all get the same answer, so ids can't be probed (D11).
  const invalid = () =>
    refuse("CONFIRMATION_INVALID", "This confirmation_id is not valid for this user. Call preview_order to get a new one.");
  if (!presented) throw invalid();

  let orderId: string;
  try {
    orderId = await db.transaction(async (tx) => {
      // 2. Lock the user's cart first. A concurrent place_order or cart edit by the same user
      //    waits here until we commit, so it sees the confirmation as used and the cart as empty.
      const cart = await lockCart(tx, userId);

      // 3. The confirmation must exist, be this user's, and carry our signature over its contents.
      const [row] = await tx
        .select()
        .from(confirmations)
        .where(and(eq(confirmations.id, presented.rowId), eq(confirmations.userId, userId)));
      if (!row) throw invalid();
      const signed = { userId, rowId: row.id, cartHash: row.cartHash, total: row.total, expiresAt: row.expiresAt };
      if (!signatureMatches(settings.confirmationSecret, signed, presented.signature)) throw invalid();

      // 4. Not used, not expired.
      if (row.usedAt !== null) {
        throw refuse("CONFIRMATION_USED", "This confirmation already placed an order. Use track_order or list the user's orders.");
      }
      if (now.getTime() >= row.expiresAt.getTime()) {
        throw refuse("CONFIRMATION_EXPIRED", "This confirmation has expired. Call preview_order again and re-confirm with the user.");
      }

      // 5. The cart must be exactly what was previewed: same dishes, same quantities, same total
      //    (a price change between preview and place also counts as a change).
      const profile = await getProfile(tx, userId);
      const state = await loadCart(tx, userId);
      const { check, json: summary } = describeCart(profile, state, now);
      if (state.restaurant === null || hashOfCart(state.restaurant.id, state) !== row.cartHash || check.budget.total !== row.total) {
        throw refuse(
          "CONFIRMATION_STALE",
          "The cart changed after the preview. Call preview_order again and show the user the new summary.",
        );
      }

      // 6. Re-run the whole policy, as preview did (defence in depth): the restaurant may have
      //    closed, or the user's diet or allergens may have changed, in the last 5 minutes.
      if (!check.ok) throw refuseCart(check);

      // 7. The two explicit "yes"es, for big orders and over-budget orders.
      if (check.budget.high_value && !input.acknowledge_high_value) {
        throw refuse(
          "HIGH_VALUE_ACK_REQUIRED",
          `The total is ₹${check.budget.total}, above ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm this amount, then call place_order again with acknowledge_high_value: true.`,
          { total: check.budget.total },
        );
      }
      if (check.budget.over_budget && !input.acknowledge_over_budget) {
        throw refuse(
          "OVER_BUDGET_ACK_REQUIRED",
          `The total is ₹${check.budget.total}, over the user's budget of ₹${profile.defaultBudget}. Ask the user, then call place_order again with acknowledge_over_budget: true.`,
          { total: check.budget.total, budget: profile.defaultBudget },
        );
      }

      // 8. Use up the confirmation. "used_at IS NULL" in the WHERE makes this a compare-and-set:
      //    only one transaction can flip it, whatever the timing.
      const marked = await tx
        .update(confirmations)
        .set({ usedAt: now })
        .where(and(eq(confirmations.id, row.id), isNull(confirmations.usedAt)))
        .returning({ id: confirmations.id });
      if (marked.length === 0) throw refuse("CONFIRMATION_USED", "This confirmation already placed an order.");

      // 9. Create the order. Items and prices are copied, so later menu changes don't rewrite it.
      //    The address comes from the profile only: no tool input or restaurant text can change it.
      const [order] = await tx
        .insert(orders)
        .values({
          userId,
          restaurantId: state.restaurant.id,
          items: state.lines.map((line) => ({ dishId: line.dish.id, name: line.dish.name, price: line.dish.price, qty: line.qty })),
          subtotal: check.budget.subtotal,
          deliveryFee: check.budget.delivery_fee,
          total: check.budget.total,
          deliveryAddress: deliverTo(profile),
          deliveryLat: profile.lat,
          deliveryLng: profile.lng,
          placedAt: now,
          prepMinutes: Math.max(...state.lines.map((line) => line.dish.prepTimeMin)),
          etaMinutes: summary.eta_minutes ?? 0,
          confirmationId: row.id,
        })
        .returning({ id: orders.id });
      if (!order) throw new Error("Order insert returned no row");

      // 10. Empty the cart, in the same transaction: either all of this happens or none of it.
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await bumpCart(tx, cart.id, null, now);
      return order.id;
    });
  } catch (error) {
    // The unique index on orders.confirmation_id is the last line of defence: if steps 2 and 8
    // were ever bypassed, a second order for the same confirmation still can't be written.
    if (isUniqueViolation(error)) throw refuse("CONFIRMATION_USED", "This confirmation already placed an order.");
    throw error;
  }

  return trackOrder(db, userId, orderId, now, settings.simSpeedup);
}
