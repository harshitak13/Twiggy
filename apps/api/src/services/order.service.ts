import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { orders, restaurants } from "../db/schema.js";
import { notFound, refuse } from "../http/errors.js";
import { toISTString } from "../domain/hours.js";
import {
  CANCELLABLE_STATUSES,
  orderStatusAt,
  orderTimeline,
  type OrderStatus,
  type SimulatedOrder,
} from "../domain/orderStatus.js";

// Reading, tracking and cancelling orders. Placing one is in checkout.service.ts.
// The user id is part of every WHERE clause, so another user's order is simply "not found" (D11).

type OrderRow = typeof orders.$inferSelect;

function simulated(order: OrderRow): SimulatedOrder {
  return {
    placedAt: order.placedAt,
    prepMinutes: order.prepMinutes,
    etaMinutes: order.etaMinutes,
    cancelledAt: order.statusOverride === "CANCELLED" ? (order.cancelledAt ?? order.placedAt) : null,
  };
}

/** The order as track_order shows it: status now, plus the timeline (past and projected). */
export function orderJson(order: OrderRow, restaurantName: string, now: Date, speedup: number) {
  const sim = simulated(order);
  const status = orderStatusAt(sim, now, speedup);
  const stages = orderTimeline(sim, speedup);
  const deliveredAt = stages.at(-1)!.at;

  // A cancelled order shows the stages it reached, then CANCELLED; nothing after.
  const timeline: Array<{ status: OrderStatus; at: string; reached: boolean }> = stages
    .filter((step) => sim.cancelledAt === null || step.at.getTime() <= sim.cancelledAt.getTime())
    .map((step) => ({ status: step.status, at: toISTString(step.at), reached: step.at.getTime() <= now.getTime() }));
  if (sim.cancelledAt !== null) timeline.push({ status: "CANCELLED", at: toISTString(sim.cancelledAt), reached: true });

  const live = status !== "CANCELLED" && status !== "DELIVERED";
  return {
    order_id: order.id,
    status,
    restaurant: { id: order.restaurantId, name: restaurantName },
    items: order.items.map((item) => ({ dish_id: item.dishId, name: item.name, price: item.price, qty: item.qty })),
    subtotal: order.subtotal,
    delivery_fee: order.deliveryFee,
    total: order.total,
    deliver_to: order.deliveryAddress,
    placed_at: toISTString(order.placedAt),
    estimated_delivery_at: status === "CANCELLED" ? null : toISTString(deliveredAt),
    eta_remaining_minutes: live ? Math.max(0, Math.ceil((deliveredAt.getTime() - now.getTime()) / 60_000)) : null,
    timeline,
    can_cancel: CANCELLABLE_STATUSES.includes(status),
    cancellation: sim.cancelledAt === null ? null : { at: toISTString(sim.cancelledAt), reason: order.cancelReason },
  };
}

async function findOrder(db: Db, userId: string, orderId: string) {
  // A non-UUID would make Postgres throw (a 500); it can't name an order, so it's a 404.
  if (!z.uuid().safeParse(orderId).success) throw notFound("Order");
  const [row] = await db
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!row) throw notFound("Order");
  return row;
}

export async function trackOrder(db: Db, userId: string, orderId: string, now: Date, speedup: number) {
  const { order, restaurantName } = await findOrder(db, userId, orderId);
  return orderJson(order, restaurantName, now, speedup);
}

/** The user's most recent order: "where's my food?" without knowing the order id. */
export async function trackLatestOrder(db: Db, userId: string, now: Date, speedup: number) {
  const [row] = await db
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(1);
  if (!row) throw notFound("Order");
  return orderJson(row.order, row.restaurantName, now, speedup);
}

/** The user's orders, newest first. */
export async function listOrders(db: Db, userId: string, now: Date, speedup: number) {
  const rows = await db
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(50);
  return { orders: rows.map((row) => orderJson(row.order, row.restaurantName, now, speedup)) };
}

/** Allowed only before cooking starts (PLACED or ACCEPTED). */
export async function cancelOrder(db: Db, userId: string, orderId: string, reason: string | undefined, now: Date, speedup: number) {
  const { order, restaurantName } = await findOrder(db, userId, orderId);
  const status = orderStatusAt(simulated(order), now, speedup);
  if (!CANCELLABLE_STATUSES.includes(status)) {
    throw refuse("CANNOT_CANCEL", `The order is ${status} and can no longer be cancelled.`, { status });
  }

  // "status_override IS NULL" makes cancelling twice at the same moment a no-op for the second call.
  const [updated] = await db
    .update(orders)
    .set({ statusOverride: "CANCELLED", cancelReason: reason ?? null, cancelledAt: now })
    .where(and(eq(orders.id, order.id), eq(orders.userId, userId), isNull(orders.statusOverride)))
    .returning();
  if (!updated) throw refuse("CANNOT_CANCEL", "The order is already cancelled.", { status: "CANCELLED" });
  return orderJson(updated, restaurantName, now, speedup);
}
