"use client";

import { OrderOutput } from "@twiggy/shared";
import { useEffect, useState } from "react";
import { z } from "zod";

const Latest = z.object({ order: OrderOutput.nullable() });
const POLL_MS = 15_000;

// The newest order and its timeline. Refetches after order tools. While an order is moving it
// takes the live status from the chat's stream (`live`), and falls back to polling when there is
// none, e.g. after a page reload (the simulator advances status with time, DECISIONS.md D20).
export function OrderTracker({ refreshKey, live }: { refreshKey: number; live: OrderOutput | null }) {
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

  // The stream is fresher than the last fetch, as long as both are about the same order.
  const shown = live !== null && (order === null || order.order_id === live.order_id) ? live : order;
  const active = shown !== null && shown.status !== "DELIVERED" && shown.status !== "CANCELLED";
  const streaming = shown !== null && shown === live;
  useEffect(() => {
    if (!active || streaming) return;
    const timer = setTimeout(() => setTick((t) => t + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [active, streaming, tick]);

  if (!shown) return null;
  return (
    <div className="rounded-lg border p-3 text-sm">
      <h2 className="mb-1 font-semibold">Latest order</h2>
      <p>{shown.restaurant.name} · ₹{shown.total}</p>
      <ol className="my-2">
        {shown.timeline.map((step) => (
          <li key={step.status} className={step.reached ? "text-green-700" : "text-neutral-400"}>
            {step.reached ? "●" : "○"} {step.status.replaceAll("_", " ")}
          </li>
        ))}
      </ol>
      {active && shown.eta_remaining_minutes !== null && <p className="text-neutral-600">Arriving in ~{shown.eta_remaining_minutes} min</p>}
    </div>
  );
}
