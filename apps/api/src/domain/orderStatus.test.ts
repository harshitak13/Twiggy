import { describe, expect, test } from "vitest";
import { orderStatusAt, orderTimeline, stageStartMinutes, type SimulatedOrder } from "./orderStatus.js";

const placedAt = new Date("2026-12-23T13:00:00+05:30");
const order: SimulatedOrder = { placedAt, prepMinutes: 15, etaMinutes: 32, cancelledAt: null };
const after = (minutes: number) => new Date(placedAt.getTime() + minutes * 60_000);

describe("order status simulator", () => {
  test("stages start at 0, 1, 3, prep and eta minutes", () => {
    expect(stageStartMinutes(order)).toEqual({ PLACED: 0, ACCEPTED: 1, PREPARING: 3, OUT_FOR_DELIVERY: 15, DELIVERED: 32 });
  });

  test.each([
    [0, "PLACED"],
    [0.99, "PLACED"],
    [1, "ACCEPTED"],
    [2.99, "ACCEPTED"],
    [3, "PREPARING"],
    [14.99, "PREPARING"],
    [15, "OUT_FOR_DELIVERY"],
    [31.99, "OUT_FOR_DELIVERY"],
    [32, "DELIVERED"],
    [600, "DELIVERED"],
  ])("%s minutes after placing: %s", (minutes, status) => {
    expect(orderStatusAt(order, after(minutes), 1)).toBe(status);
  });

  test("speedup 10 runs the same timeline ten times faster", () => {
    expect(orderStatusAt(order, after(0.3), 10)).toBe("PREPARING"); // 3 sim-minutes
    expect(orderStatusAt(order, after(3.2), 10)).toBe("DELIVERED"); // 32 sim-minutes
    expect(orderTimeline(order, 10).at(-1)).toEqual({ status: "DELIVERED", at: after(3.2) });
  });

  test("a cancelled order stays CANCELLED whatever the time", () => {
    const cancelled = { ...order, cancelledAt: after(0.5) };
    expect(orderStatusAt(cancelled, after(0.6), 1)).toBe("CANCELLED");
    expect(orderStatusAt(cancelled, after(600), 1)).toBe("CANCELLED");
  });

  test("a stage never starts before the previous one, even with odd inputs", () => {
    expect(stageStartMinutes({ prepMinutes: 2, etaMinutes: 1 })).toMatchObject({ OUT_FOR_DELIVERY: 3, DELIVERED: 3 });
  });
});
