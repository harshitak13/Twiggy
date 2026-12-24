// "Your usual": the user's top restaurants and dishes, ranked by how often and how recently they
// ordered them. Pure (no database, no clock), so the ranking is tested directly (usuals.test.ts).
//
// Each order counts 1 on the day it was placed and half as much every HALF_LIFE_DAYS after that.
// So frequency wins among recent orders, but a burst of orders months ago fades behind what the
// user eats now.

export const HALF_LIFE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PastOrder = {
  restaurantId: string;
  restaurantName: string;
  placedAt: Date;
  items: Array<{ dishId: string; name: string; qty: number }>;
};

export type RankedRestaurant = {
  restaurantId: string;
  restaurantName: string;
  orderCount: number;
  lastOrderedAt: Date;
  score: number;
};

export type RankedDish = {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurantName: string;
  timesOrdered: number;
  // The quantity in the most recent order containing the dish: "×2" if that's what they get now.
  usualQty: number;
  lastOrderedAt: Date;
  score: number;
};

/** 1 for an order placed now, 0.5 after HALF_LIFE_DAYS, 0.25 after twice that. */
export function orderWeight(placedAt: Date, now: Date): number {
  const ageDays = Math.max(0, now.getTime() - placedAt.getTime()) / DAY_MS;
  return 0.5 ** (ageDays / HALF_LIFE_DAYS);
}

/** Highest score first; on a tie, the more recent one. Callers break a full tie by id, so the order never wobbles. */
function byScoreThenRecency(a: { score: number; lastOrderedAt: Date }, b: { score: number; lastOrderedAt: Date }): number {
  return b.score - a.score || b.lastOrderedAt.getTime() - a.lastOrderedAt.getTime();
}

export function rankUsuals(orders: readonly PastOrder[], now: Date): { restaurants: RankedRestaurant[]; dishes: RankedDish[] } {
  const restaurants = new Map<string, RankedRestaurant>();
  const dishes = new Map<string, RankedDish>();

  for (const order of orders) {
    const weight = orderWeight(order.placedAt, now);
    const isNewer = (last: Date) => order.placedAt.getTime() > last.getTime();

    const r = restaurants.get(order.restaurantId);
    if (r) {
      r.orderCount += 1;
      r.score += weight;
      if (isNewer(r.lastOrderedAt)) r.lastOrderedAt = order.placedAt;
    } else {
      restaurants.set(order.restaurantId, {
        restaurantId: order.restaurantId,
        restaurantName: order.restaurantName,
        orderCount: 1,
        lastOrderedAt: order.placedAt,
        score: weight,
      });
    }

    for (const item of order.items) {
      const d = dishes.get(item.dishId);
      if (d) {
        d.timesOrdered += 1;
        d.score += weight;
        if (isNewer(d.lastOrderedAt)) {
          d.lastOrderedAt = order.placedAt;
          d.usualQty = item.qty;
        }
      } else {
        dishes.set(item.dishId, {
          dishId: item.dishId,
          name: item.name,
          restaurantId: order.restaurantId,
          restaurantName: order.restaurantName,
          timesOrdered: 1,
          usualQty: item.qty,
          lastOrderedAt: order.placedAt,
          score: weight,
        });
      }
    }
  }

  return {
    restaurants: [...restaurants.values()].sort((a, b) => byScoreThenRecency(a, b) || a.restaurantId.localeCompare(b.restaurantId)),
    dishes: [...dishes.values()].sort((a, b) => byScoreThenRecency(a, b) || a.dishId.localeCompare(b.dishId)),
  };
}
