import type { OrderOutput } from "@twiggy/shared";
import { describe, expect, it } from "vitest";
import { statusLine } from "./orderStatus";

const order = (status: OrderOutput["status"], eta: number | null): OrderOutput => ({
  order_id: "o1",
  status,
  restaurant: { id: "R001", name: "Chaat Hub 1" },
  items: [],
  subtotal: 100,
  delivery_fee: 20,
  total: 120,
  deliver_to: "Bengaluru",
  placed_at: "2026-12-23T13:00:00+05:30",
  estimated_delivery_at: null,
  eta_remaining_minutes: eta,
  timeline: [],
  can_cancel: false,
  cancellation: null,
});

describe("statusLine", () => {
  it("shows minutes to go while the order is moving", () => {
    expect(statusLine(order("OUT_FOR_DELIVERY", 12))).toBe("🛵 Out for delivery, ~12 min");
    expect(statusLine(order("PREPARING", 25))).toBe("🍳 Preparing your food, ~25 min");
  });

  it("no minutes once it's over", () => {
    expect(statusLine(order("DELIVERED", 0))).toBe("🎉 Delivered. Enjoy your meal!");
    expect(statusLine(order("CANCELLED", null))).toBe("❌ Order cancelled");
  });
});
