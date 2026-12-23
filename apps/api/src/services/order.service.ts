import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { orders } from "../db/schema.js";
import { notFound } from "../http/errors.js";

// Only the read path exists so far; placing and cancelling come with checkout.
// The user id is part of the WHERE clause, so another user's order is simply "not found".
export async function getOrder(db: Db, userId: string, orderId: string) {
  if (!z.uuid().safeParse(orderId).success) throw notFound("Order");
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!order) throw notFound("Order");
  return order;
}
