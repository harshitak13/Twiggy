import { afterAll, beforeAll, expect, test } from "vitest";
import { confirmations, orders } from "../db/schema.js";
import { signupUser, startTestApp, type TestApp } from "../test/harness.js";

// Per-user isolation: every service filters by the caller's user id, so another user's
// resource is indistinguishable from one that doesn't exist (404, never 403, which would
// confirm the id is real).
//
// Carts have no id in the API at all (each user has exactly one, found by user id), so there
// is nothing to address across users; the cart test below checks that one user's changes
// never show up in another's cart. Confirmation ids across users: orders.routes.test.ts.

let app: TestApp;
let alice: string;
let bob: string;
let bobOrderId: string;
let bobTokenId: string;

beforeAll(async () => {
  app = await startTestApp();
  alice = await signupUser(app, "alice@example.com");
  bob = await signupUser(app, "bob@example.com");

  // Bob has an order (inserted directly: checkout doesn't exist yet) and an API token.
  const bobProfile = await app.call<{ city: string }>("GET", "/api/profile", { token: bob });
  if (bobProfile.status !== 200) throw new Error(`setup: Bob's profile returned ${bobProfile.status}`);
  const bobToken = await app.call<{ id: string }>("POST", "/api/tokens", { token: bob, body: {} });
  bobTokenId = bobToken.body.id;

  const bobUserId = (await app.db.query.users.findFirst({ where: (u, { eq }) => eq(u.email, "bob@example.com") }))!.id;
  const [confirmation] = await app.db
    .insert(confirmations)
    .values({ userId: bobUserId, cartHash: "x", total: 300, requiresHighValueAck: false, expiresAt: new Date() })
    .returning();
  const [order] = await app.db
    .insert(orders)
    .values({
      userId: bobUserId,
      restaurantId: "R001",
      items: [{ dishId: "D0001", name: "Dosa", price: 260, qty: 1 }],
      subtotal: 260,
      deliveryFee: 40,
      total: 300,
      deliveryLat: 13,
      deliveryLng: 77.6,
      placedAt: new Date(),
      prepMinutes: 10,
      etaMinutes: 30,
      confirmationId: confirmation!.id,
    })
    .returning();
  bobOrderId = order!.id;
});
afterAll(() => app.close());

test("Bob can read his own order", async () => {
  expect((await app.call("GET", `/api/orders/${bobOrderId}`, { token: bob })).status).toBe(200);
});

test("Alice reading Bob's order by id gets 404, same as a random id", async () => {
  const bobs = await app.call("GET", `/api/orders/${bobOrderId}`, { token: alice });
  const random = await app.call("GET", `/api/orders/00000000-0000-4000-8000-000000000000`, { token: alice });
  expect(bobs.status).toBe(404);
  expect(bobs.body).toEqual(random.body);
});

test("Alice revoking Bob's token by id gets 404, and the token still works", async () => {
  expect((await app.call("DELETE", `/api/tokens/${bobTokenId}`, { token: alice })).status).toBe(404);
  const list = await app.call<{ tokens: Array<{ id: string; revokedAt: string | null }> }>("GET", "/api/tokens", {
    token: bob,
  });
  expect(list.body.tokens.find((t) => t.id === bobTokenId)?.revokedAt).toBeNull();
});

test("Alice's token list doesn't include Bob's tokens", async () => {
  const list = await app.call<{ tokens: unknown[] }>("GET", "/api/tokens", { token: alice });
  expect(list.body.tokens).toEqual([]);
});

test("ids that aren't even UUIDs are 404 too, not 500", async () => {
  expect((await app.call("GET", "/api/orders/not-a-uuid", { token: alice })).status).toBe(404);
  expect((await app.call("DELETE", "/api/tokens/not-a-uuid", { token: alice })).status).toBe(404);
});

test("Alice cancelling Bob's order by id gets 404, and his order is untouched", async () => {
  expect((await app.call("POST", `/api/orders/${bobOrderId}/cancel`, { token: alice, body: {} })).status).toBe(404);
  const bobs = await app.call<{ status: string }>("GET", `/api/orders/${bobOrderId}`, { token: bob });
  expect(bobs.body.status).not.toBe("CANCELLED");
});

test("Alice's order list doesn't include Bob's order", async () => {
  const list = await app.call<{ orders: unknown[] }>("GET", "/api/orders", { token: alice });
  expect(list.body.orders).toEqual([]);
});

test("each user's cart is their own", async () => {
  await app.call("POST", "/api/cart/items", { token: bob, body: { dish_id: "D0001" } });
  const alices = await app.call<{ items: unknown[] }>("GET", "/api/cart", { token: alice });
  expect(alices.body.items).toEqual([]);
  // Clearing Alice's cart doesn't touch Bob's.
  await app.call("DELETE", "/api/cart", { token: alice });
  const bobs = await app.call<{ items: unknown[] }>("GET", "/api/cart", { token: bob });
  expect(bobs.body.items).toHaveLength(1);
});
