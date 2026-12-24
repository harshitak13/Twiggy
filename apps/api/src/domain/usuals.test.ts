import { describe, expect, test } from "vitest";
import { HALF_LIFE_DAYS, orderWeight, rankUsuals, type PastOrder } from "./usuals.js";

const NOW = new Date("2026-12-23T13:00:00+05:30");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const order = (restaurantId: string, days: number, items: Array<[dishId: string, qty: number]>): PastOrder => ({
  restaurantId,
  restaurantName: `Restaurant ${restaurantId}`,
  placedAt: daysAgo(days),
  items: items.map(([dishId, qty]) => ({ dishId, name: `Dish ${dishId}`, qty })),
});

describe("orderWeight", () => {
  test("1 today, halves every HALF_LIFE_DAYS", () => {
    expect(orderWeight(NOW, NOW)).toBe(1);
    expect(orderWeight(daysAgo(HALF_LIFE_DAYS), NOW)).toBeCloseTo(0.5);
    expect(orderWeight(daysAgo(2 * HALF_LIFE_DAYS), NOW)).toBeCloseTo(0.25);
  });

  test("an order 'in the future' (clock skew) counts as today, never more", () => {
    expect(orderWeight(new Date(NOW.getTime() + 60_000), NOW)).toBe(1);
  });
});

describe("rankUsuals", () => {
  test("no orders: nothing to rank", () => {
    expect(rankUsuals([], NOW)).toEqual({ restaurants: [], dishes: [] });
  });

  test("frequency wins among recent orders", () => {
    const { restaurants, dishes } = rankUsuals(
      [order("R1", 1, [["D1", 1]]), order("R2", 2, [["D2", 1]]), order("R2", 3, [["D2", 1]])],
      NOW,
    );
    expect(restaurants.map((r) => r.restaurantId)).toEqual(["R2", "R1"]);
    expect(restaurants[0]).toMatchObject({ orderCount: 2, lastOrderedAt: daysAgo(2) });
    expect(dishes.map((d) => d.dishId)).toEqual(["D2", "D1"]);
    expect(dishes[0]).toMatchObject({ timesOrdered: 2 });
  });

  test("recency beats old frequency: three orders two months ago lose to two this week", () => {
    const old = [60, 61, 62].map((days) => order("R_OLD", days, [["D_OLD", 1]]));
    const recent = [1, 3].map((days) => order("R_NEW", days, [["D_NEW", 1]]));
    const { restaurants, dishes } = rankUsuals([...old, ...recent], NOW);
    expect(restaurants[0]!.restaurantId).toBe("R_NEW");
    expect(dishes[0]!.dishId).toBe("D_NEW");
  });

  test("usual quantity is the one from the most recent order, whatever order the input is in", () => {
    const { dishes } = rankUsuals([order("R1", 1, [["D1", 2]]), order("R1", 10, [["D1", 1]])], NOW);
    expect(dishes[0]).toMatchObject({ usualQty: 2, lastOrderedAt: daysAgo(1) });
    const reversed = rankUsuals([order("R1", 10, [["D1", 1]]), order("R1", 1, [["D1", 2]])], NOW);
    expect(reversed.dishes[0]).toMatchObject({ usualQty: 2, lastOrderedAt: daysAgo(1) });
  });

  test("each dish remembers its restaurant; a two-dish order counts once for the restaurant", () => {
    const { restaurants, dishes } = rankUsuals([order("R1", 0, [["D1", 1], ["D2", 3]])], NOW);
    expect(restaurants).toEqual([
      { restaurantId: "R1", restaurantName: "Restaurant R1", orderCount: 1, lastOrderedAt: NOW, score: 1 },
    ]);
    expect(dishes.map((d) => [d.dishId, d.restaurantId, d.usualQty])).toEqual([
      ["D1", "R1", 1],
      ["D2", "R1", 3],
    ]);
  });

  test("full ties are broken by id, so the ranking is stable", () => {
    const { restaurants } = rankUsuals([order("R2", 5, [["D2", 1]]), order("R1", 5, [["D1", 1]])], NOW);
    expect(restaurants.map((r) => r.restaurantId)).toEqual(["R1", "R2"]);
  });
});
