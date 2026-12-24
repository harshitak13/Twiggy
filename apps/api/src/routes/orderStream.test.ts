import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { evalUser, startTestApp, type TestApp } from "../test/harness.js";

// GET /api/orders/:id/stream (orderStream.ts). The harness checks every 20 ms and heartbeats every
// 50 ms, and its clock only moves when a test moves it, so each status change below is one we caused.

type Order = { order_id: string; status: string; timeline: Array<{ status: string; at: string }> };

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterEach(() => app.advanceTo(0));
afterAll(() => app.close());

/** A fresh user with one placed order: Masala Dosa at R001, open at the harness's 13:00. */
async function placedOrder(): Promise<{ token: string; order: Order }> {
  const token = await evalUser(app, { diet: "veg", city: "Bengaluru" });
  await app.call("POST", "/api/cart/items", { token, body: { dish_id: "D0001", qty: 1 } });
  const preview = await app.call<{ confirmation_id: string }>("POST", "/api/orders/preview", { token });
  const placed = await app.call<Order>("POST", "/api/orders", { token, body: { confirmation_id: preview.body.confirmation_id } });
  expect(placed.status).toBe(201);
  return { token, order: placed.body };
}

/** Reads an SSE body one block (the text between blank lines) at a time; null when the stream ends. */
function sseBlocks(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    async next(): Promise<string | null> {
      for (;;) {
        const end = buffer.indexOf("\n\n");
        if (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          return block;
        }
        const { value, done } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
    },
    close: () => reader.cancel(),
  };
}

async function openStream(token: string, orderId: string) {
  const res = await fetch(`${app.baseUrl}/api/orders/${orderId}/stream`, { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
  const blocks = sseBlocks(res.body!);

  /** The next status event, skipping heartbeats; null when the server ended the stream. */
  async function nextStatus(): Promise<Order | null> {
    for (;;) {
      const block = await blocks.next();
      if (block === null) return null;
      if (block === ": heartbeat") continue;
      const [event, data] = block.split("\n");
      expect(event).toBe("event: status");
      return JSON.parse(data!.slice("data: ".length)) as Order;
    }
  }
  return { nextStatus, blocks };
}

describe("status transitions", () => {
  test("one event per change, in order, from PLACED to DELIVERED; then the stream ends", async () => {
    const { token, order } = await placedOrder();
    const { nextStatus } = await openStream(token, order.order_id);

    // The current status straight away, before the clock moves.
    expect((await nextStatus())?.status).toBe("PLACED");

    // Move the clock to the start of each later stage (the order's own timeline).
    const seen: Array<string | undefined> = [];
    for (const stage of order.timeline.slice(1)) {
      app.setNow(new Date(stage.at));
      const event = await nextStatus();
      seen.push(event?.status);
      expect(event?.order_id).toBe(order.order_id);
    }
    expect(seen).toEqual(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(await nextStatus()).toBeNull();
  });

  test("a cancellation is pushed as CANCELLED, and the stream ends", async () => {
    const { token, order } = await placedOrder();
    const { nextStatus } = await openStream(token, order.order_id);
    expect((await nextStatus())?.status).toBe("PLACED");

    const cancelled = await app.call("POST", `/api/orders/${order.order_id}/cancel`, { token, body: { reason: "changed my mind" } });
    expect(cancelled.status).toBe(200);
    expect((await nextStatus())?.status).toBe("CANCELLED");
    expect(await nextStatus()).toBeNull();
  });

  test("several stages passed between two checks: only the latest status is sent", async () => {
    const { token, order } = await placedOrder();
    const { nextStatus, blocks } = await openStream(token, order.order_id);
    expect((await nextStatus())?.status).toBe("PLACED");

    app.setNow(new Date(order.timeline.find((s) => s.status === "OUT_FOR_DELIVERY")!.at));
    expect((await nextStatus())?.status).toBe("OUT_FOR_DELIVERY");
    await blocks.close();
  });

  test("an order that's already delivered: one event and the stream ends at once", async () => {
    const { token, order } = await placedOrder();
    app.advanceTo(24 * 60);
    const { nextStatus } = await openStream(token, order.order_id);
    expect((await nextStatus())?.status).toBe("DELIVERED");
    expect(await nextStatus()).toBeNull();
  });
});

test("while nothing changes, only heartbeats arrive", async () => {
  const { token, order } = await placedOrder();
  const { nextStatus, blocks } = await openStream(token, order.order_id);
  expect((await nextStatus())?.status).toBe("PLACED");
  expect(await blocks.next()).toBe(": heartbeat");
  expect(await blocks.next()).toBe(": heartbeat");
  await blocks.close();
});

test("someone else's order, a made-up id, or no token: a JSON error, never a stream", async () => {
  const { order } = await placedOrder();
  const stranger = await evalUser(app, { diet: "veg", city: "Bengaluru" });

  const notYours = await app.call<{ error: string }>("GET", `/api/orders/${order.order_id}/stream`, { token: stranger });
  expect(notYours).toMatchObject({ status: 404, body: { error: "not_found" } });

  const madeUp = await app.call<{ error: string }>("GET", "/api/orders/not-an-order/stream", { token: stranger });
  expect(madeUp).toMatchObject({ status: 404, body: { error: "not_found" } });

  expect((await app.call("GET", `/api/orders/${order.order_id}/stream`)).status).toBe(401);
});
