// The order-status simulator. Status is computed, never stored: it's a pure function of when the
// order was placed, how long it takes, the demo speed-up and the time now (DECISIONS.md D20).
// Only a cancellation is stored, because it's a user action, not the passing of time.

export const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];
export type OrderStatus = OrderStage | "CANCELLED";

// The restaurant accepts after 1 minute and starts cooking at 3. Before cooking starts, cancelling
// costs the restaurant nothing, so that's the cancellation window.
const ACCEPTED_AT_MIN = 1;
const PREPARING_AT_MIN = 3;
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = ["PLACED", "ACCEPTED"];

export type SimulatedOrder = {
  placedAt: Date;
  // Cooking ends at prepMinutes; the food is at the door at etaMinutes (prep + ride + handover, D13).
  prepMinutes: number;
  etaMinutes: number;
  cancelledAt: Date | null;
};

/** Minutes after placing at which each stage starts, in real (not sped-up) minutes. */
export function stageStartMinutes(order: Pick<SimulatedOrder, "prepMinutes" | "etaMinutes">): Record<OrderStage, number> {
  // Dataset prep times are 10 to 30 minutes, but never let a stage start before the one before it.
  const outForDelivery = Math.max(order.prepMinutes, PREPARING_AT_MIN);
  return {
    PLACED: 0,
    ACCEPTED: ACCEPTED_AT_MIN,
    PREPARING: PREPARING_AT_MIN,
    OUT_FOR_DELIVERY: outForDelivery,
    DELIVERED: Math.max(order.etaMinutes, outForDelivery),
  };
}

/** When each stage starts (or started). speedup 10 makes a 30-minute order take 3 minutes. */
export function orderTimeline(order: SimulatedOrder, speedup: number): Array<{ status: OrderStage; at: Date }> {
  const starts = stageStartMinutes(order);
  return ORDER_STAGES.map((status) => ({
    status,
    at: new Date(order.placedAt.getTime() + (starts[status] * 60_000) / speedup),
  }));
}

/** The status at `now`: the last stage that has started, unless the order was cancelled. */
export function orderStatusAt(order: SimulatedOrder, now: Date, speedup: number): OrderStatus {
  if (order.cancelledAt !== null) return "CANCELLED";
  let current: OrderStage = "PLACED";
  for (const step of orderTimeline(order, speedup)) {
    if (now.getTime() >= step.at.getTime()) current = step.status;
  }
  return current;
}
