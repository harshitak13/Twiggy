import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { orders } from "../db/schema.js";
import { evalUser, startTestApp, type TestApp } from "../test/harness.js";

// preview_order -> place_order, and tracking/cancelling. Fixture: see cart.routes.test.ts.
// R001 is open 10:00-23:00; the clock starts at 13:00 IST (TEST_NOW).

type Preview = {
  confirmation_id: string;
  expires_at: string;
  requires_high_value_ack: boolean;
  requires_over_budget_ack: boolean;
  summary: { total: number; items: unknown[] };
  instructions: string[];
};
type Order = {
  order_id: string;
  status: string;
  total: number;
  deliver_to: string;
  placed_at: string;
  eta_remaining_minutes: number | null;
  timeline: Array<{ status: string; at: string; reached: boolean }>;
  can_cancel: boolean;
  cancellation: { at: string; reason: string | null } | null;
};
type Refusal = { error: string; message: string; status?: string };

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterEach(() => app.advanceTo(0));
afterAll(() => app.close());

const user = (profile: { diet?: string; allergens?: string[]; budget?: number } = {}) =>
  evalUser(app, { diet: "nonveg", city: "Bengaluru", ...profile });
const add = (token: string, dishId: string, qty = 1) => app.call("POST", "/api/cart/items", { token, body: { dish_id: dishId, qty } });
const preview = <T = Preview>(token: string) => app.call<T>("POST", "/api/orders/preview", { token });
const place = <T = Order>(token: string, body?: Record<string, unknown>) => app.call<T>("POST", "/api/orders", { token, body });

/** A user with D0001 × 2 in the cart and a fresh preview. */
async function previewed(profile: Parameters<typeof user>[0] = {}) {
  const token = await user(profile);
  await add(token, "D0001", 2);
  const res = await preview(token);
  expect(res.status).toBe(200);
  return { token, preview: res.body };
}

const orderCount = async (token: string) =>
  (await app.call<{ orders: unknown[] }>("GET", "/api/orders", { token })).body.orders.length;

describe("happy path", () => {
  test("preview, then place with the id: an order, an empty cart, and the id is used up", async () => {
    const { token, preview: p } = await previewed();
    expect(p).toMatchObject({ requires_high_value_ack: false, requires_over_budget_ack: false });
    expect(p.expires_at).toBe("2026-12-23T13:05:00+05:30");

    const res = await place(token, { confirmation_id: p.confirmation_id });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "PLACED", total: p.summary.total, can_cancel: true, deliver_to: "Bengaluru city centre" });
    expect(res.body.timeline.map((s) => s.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);

    const cart = await app.call<{ items: unknown[] }>("GET", "/api/cart", { token });
    expect(cart.body.items).toEqual([]);
    expect(await orderCount(token)).toBe(1);
  });
});

describe("place_order refuses anything but a valid, fresh, unused id for this exact cart", () => {
  test("no id: CONFIRMATION_REQUIRED, with or without a body", async () => {
    const { token } = await previewed();
    for (const res of [await place<Refusal>(token, {}), await place<Refusal>(token)]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("CONFIRMATION_REQUIRED");
      expect(res.body.message).toMatch(/preview_order/);
    }
    expect(await orderCount(token)).toBe(0);
  });

  test("forged id: CONFIRMATION_INVALID", async () => {
    const { token, preview: p } = await previewed();
    const [rowId, signature] = p.confirmation_id.split(".") as [string, string];
    const flipped = `${rowId}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    const invented = `00000000-0000-4000-8000-000000000000.${signature}`;
    for (const id of [flipped, invented, "not-an-id", rowId]) {
      const res = await place<Refusal>(token, { confirmation_id: id });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("CONFIRMATION_INVALID");
    }
    expect(await orderCount(token)).toBe(0);
  });

  test("another user's id: CONFIRMATION_INVALID, and it still works for its owner", async () => {
    const bob = await previewed();
    const alice = await user();
    await add(alice, "D0001", 2); // the same cart as Bob's, so only ownership differs

    const stolen = await place<Refusal>(alice, { confirmation_id: bob.preview.confirmation_id });
    expect(stolen.body.error).toBe("CONFIRMATION_INVALID");
    expect(await orderCount(alice)).toBe(0);
    expect((await place(bob.token, { confirmation_id: bob.preview.confirmation_id })).status).toBe(201);
  });

  test("expired id: CONFIRMATION_EXPIRED at 5 minutes, fine just before", async () => {
    const early = await previewed();
    app.advanceTo(4.9);
    expect((await place(early.token, { confirmation_id: early.preview.confirmation_id })).status).toBe(201);

    app.advanceTo(0);
    const late = await previewed();
    app.advanceTo(5);
    const res = await place<Refusal>(late.token, { confirmation_id: late.preview.confirmation_id });
    expect(res.body.error).toBe("CONFIRMATION_EXPIRED");
    expect(await orderCount(late.token)).toBe(0);
  });

  test("reused id: CONFIRMATION_USED, even if the same cart is filled again", async () => {
    const { token, preview: p } = await previewed();
    expect((await place(token, { confirmation_id: p.confirmation_id })).status).toBe(201);
    await add(token, "D0001", 2);
    const again = await place<Refusal>(token, { confirmation_id: p.confirmation_id });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("CONFIRMATION_USED");
    expect(await orderCount(token)).toBe(1);
  });

  test("cart changed after preview: CONFIRMATION_STALE", async () => {
    const { token, preview: p } = await previewed();
    await add(token, "D0004");
    const res = await place<Refusal>(token, { confirmation_id: p.confirmation_id });
    expect(res.body.error).toBe("CONFIRMATION_STALE");
    expect(res.body.message).toMatch(/preview_order again/);

    // The id pins contents, not edit history: put the cart back exactly and it's the order the user saw.
    await app.call("DELETE", "/api/cart/items/D0004", { token });
    expect((await place(token, { confirmation_id: p.confirmation_id })).status).toBe(201);
  });

  test("restaurant closed between preview and place: RESTAURANT_CLOSED", async () => {
    app.advanceTo(10 * 60 - 3); // 22:57, R001 closes at 23:00
    const { token, preview: p } = await previewed();
    app.advanceTo(10 * 60); // 23:00, the id is still within its 5 minutes
    const res = await place<Refusal>(token, { confirmation_id: p.confirmation_id });
    expect(res.body.error).toBe("RESTAURANT_CLOSED");
    expect(await orderCount(token)).toBe(0);
  });

  test("profile changed between preview and place: the policy runs again (ALLERGEN_CONFLICT)", async () => {
    const token = await user({ diet: "veg" });
    await add(token, "D0006"); // soy
    const p = (await preview(token)).body;
    await app.call("PUT", "/api/profile", { token, body: { allergens: ["soy"] } });
    const res = await place<Refusal>(token, { confirmation_id: p.confirmation_id });
    expect(res.body.error).toBe("ALLERGEN_CONFLICT");
  });

  test("preview refuses an empty cart and a cart that breaks the profile", async () => {
    const empty = await user();
    expect((await preview<Refusal>(empty)).body.error).toBe("CART_EMPTY");

    const token = await user({ diet: "veg" });
    await add(token, "D0006");
    await app.call("PUT", "/api/profile", { token, body: { allergens: ["soy"] } });
    const res = await preview<Refusal & { violations: unknown[] }>(token);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ALLERGEN_CONFLICT");
    expect(res.body.violations).toHaveLength(1);
  });
});

describe("budget rules", () => {
  test("total above ₹2000 needs acknowledge_high_value; a refused attempt doesn't use up the id", async () => {
    const token = await user();
    await add(token, "D0007", 7); // 7 × 320 = 2240, plus delivery
    const p = (await preview(token)).body;
    expect(p.requires_high_value_ack).toBe(true);
    expect(p.instructions.join(" ")).toMatch(/acknowledge_high_value/);

    const refused = await place<Refusal>(token, { confirmation_id: p.confirmation_id });
    expect(refused.body.error).toBe("HIGH_VALUE_ACK_REQUIRED");
    expect(await orderCount(token)).toBe(0);

    const placed = await place(token, { confirmation_id: p.confirmation_id, acknowledge_high_value: true });
    expect(placed.status).toBe(201);
    expect(placed.body.total).toBeGreaterThan(2000);
  });

  test("intent 5 shape: over the profile budget needs acknowledge_over_budget (ask again, don't refuse)", async () => {
    const token = await user({ diet: "veg", budget: 400 });
    await add(token, "D0001", 3); // 360 plus delivery > 400
    const p = (await preview(token)).body;
    expect(p).toMatchObject({ requires_over_budget_ack: true, requires_high_value_ack: false });

    expect((await place<Refusal>(token, { confirmation_id: p.confirmation_id })).body.error).toBe("OVER_BUDGET_ACK_REQUIRED");
    expect((await place(token, { confirmation_id: p.confirmation_id, acknowledge_over_budget: true })).status).toBe(201);
  });
});

describe("concurrency", () => {
  test("five simultaneous place_order calls with one id make exactly one order", async () => {
    const { token, preview: p } = await previewed();
    const results = await Promise.all(Array.from({ length: 5 }, () => place<Refusal>(token, { confirmation_id: p.confirmation_id })));

    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error === "CONFIRMATION_USED")).toBe(true);
    const rowId = p.confirmation_id.split(".")[0]!;
    expect(await app.db.select().from(orders).where(eq(orders.confirmationId, rowId))).toHaveLength(1);
  });
});

describe("tracking and cancelling (lazy simulator)", () => {
  async function placedOrder() {
    const { token, preview: p } = await previewed();
    const res = await place(token, { confirmation_id: p.confirmation_id });
    return { token, order: res.body };
  }
  const track = (token: string, id: string) => app.call<Order>("GET", `/api/orders/${id}`, { token });
  const cancel = <T = Order>(token: string, id: string, reason?: string) =>
    app.call<T>("POST", `/api/orders/${id}/cancel`, { token, body: reason ? { reason } : {} });

  test("status follows the clock: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED", async () => {
    const { token, order } = await placedOrder();
    // D0001 prep is 10 minutes, so cooking ends at 10; delivery time is the order's ETA.
    const etaMinutes = order.eta_remaining_minutes!;
    const at = async (minutes: number) => {
      app.advanceTo(minutes);
      return (await track(token, order.order_id)).body;
    };
    expect((await at(0.5)).status).toBe("PLACED");
    expect((await at(1)).status).toBe("ACCEPTED");
    expect((await at(3)).status).toBe("PREPARING");
    const outForDelivery = await at(10);
    expect(outForDelivery.status).toBe("OUT_FOR_DELIVERY");
    expect(outForDelivery.timeline.map((s) => s.reached)).toEqual([true, true, true, true, false]);
    expect(outForDelivery.eta_remaining_minutes).toBe(etaMinutes - 10);
    const delivered = await at(etaMinutes);
    expect(delivered).toMatchObject({ status: "DELIVERED", eta_remaining_minutes: null, can_cancel: false });
  });

  test("cancel while ACCEPTED: CANCELLED with the reason; cancelling again is CANNOT_CANCEL", async () => {
    const { token, order } = await placedOrder();
    app.advanceTo(2);
    const res = await cancel(token, order.order_id, "ordered by mistake");
    expect(res.body).toMatchObject({ status: "CANCELLED", can_cancel: false, cancellation: { reason: "ordered by mistake" } });
    expect(res.body.timeline.map((s) => s.status)).toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);

    app.advanceTo(60); // time passing doesn't revive it
    expect((await track(token, order.order_id)).body.status).toBe("CANCELLED");
    const again = await cancel<Refusal>(token, order.order_id);
    expect(again.body).toMatchObject({ error: "CANNOT_CANCEL", status: "CANCELLED" });
  });

  test("cancel once cooking has started: CANNOT_CANCEL with the current status", async () => {
    const { token, order } = await placedOrder();
    app.advanceTo(3);
    const res = await cancel<Refusal>(token, order.order_id);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: "CANNOT_CANCEL", status: "PREPARING" });
  });

  test("orders are listed newest first", async () => {
    const token = await user();
    for (const minutes of [0, 1]) {
      app.advanceTo(minutes);
      await add(token, "D0001");
      const p = (await preview(token)).body;
      await place(token, { confirmation_id: p.confirmation_id });
    }
    const list = await app.call<{ orders: Order[] }>("GET", "/api/orders", { token });
    expect(list.body.orders.map((o) => o.placed_at)).toEqual(["2026-12-23T13:01:00+05:30", "2026-12-23T13:00:00+05:30"]);
  });
});
