import type { OrderOutput } from "@twiggy/shared";

// The one-line chat notes for live order status ("🛵 Out for delivery, ~12 min"). Pure and
// browser-safe, so it's tested directly (orderStatus.test.ts).

type Status = OrderOutput["status"];

/** After these the API ends the stream, and the browser must not reconnect. */
export const FINAL_STATUSES: ReadonlySet<Status> = new Set<Status>(["DELIVERED", "CANCELLED"]);

const LINES: Record<Status, string> = {
  PLACED: "🧾 Order placed",
  ACCEPTED: "✅ Restaurant accepted your order",
  PREPARING: "🍳 Preparing your food",
  OUT_FOR_DELIVERY: "🛵 Out for delivery",
  DELIVERED: "🎉 Delivered. Enjoy your meal!",
  CANCELLED: "❌ Order cancelled",
};

export function statusLine(order: OrderOutput): string {
  const line = LINES[order.status];
  if (FINAL_STATUSES.has(order.status) || order.eta_remaining_minutes === null) return line;
  return `${line}, ~${order.eta_remaining_minutes} min`;
}
