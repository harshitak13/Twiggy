"use client";

import { OrderOutput } from "@twiggy/shared";
import { useEffect, useState } from "react";
import { z } from "zod";

const Latest = z.object({ order: OrderOutput.nullable() });
const POLL_MS = 15_000;

// The newest order and its timeline. Refetches after order tools, and polls while the order is
// still moving, because the server's simulator advances the status with time (DECISIONS.md D20).
export function OrderTracker({ refreshKey }: { refreshKey: number }) {
  const [order, setOrder] = useState<OrderOutput | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/orders/latest", { cache: "no-store" })
      .then((res) => res.json())
      .then((json: unknown) => {
        const parsed = Latest.safeParse(json);
        if (!cancelled && parsed.success) setOrder(parsed.data.order);
      })
      .catch(() => {}); // the tracker is secondary: keep showing the last known state
    return () => {
      cancelled = true;
    };
  }, [refreshKey, tick]);

  const active = order !== null && order.status !== "DELIVERED" && order.status !== "CANCELLED";
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setTick((t) => t + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [active, tick]);

  if (!order) return null;
  return (
    <div className="rounded-lg border p-3 text-sm">
      <h2 className="mb-1 font-semibold">Latest order</h2>
      <p>{order.restaurant.name} · ₹{order.total}</p>
      <ol className="my-2">
        {order.timeline.map((step) => (
          <li key={step.status} className={step.reached ? "text-green-700" : "text-neutral-400"}>
            {step.reached ? "●" : "○"} {step.status.replaceAll("_", " ")}
          </li>
        ))}
      </ol>
      {active && order.eta_remaining_minutes !== null && <p className="text-neutral-600">Arriving in ~{order.eta_remaining_minutes} min</p>}
    </div>
  );
}
