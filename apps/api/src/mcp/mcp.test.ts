import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { apiTokens, toolCalls } from "../db/schema.js";
import { hashApiToken } from "../auth/apiToken.js";
import { evalUser, signupUser, startTestApp, type TestApp } from "../test/harness.js";

// The MCP server through the official SDK client, over real HTTP, as a judge's harness would
// connect. The client also validates every successful result against the tool's outputSchema.
// Fixture: see routes/cart.routes.test.ts (13:00 IST, Bengaluru: R001 South Indian open).

type Structured = Record<string, unknown> & { code?: string };
type ToolResult = { isError?: boolean; structuredContent?: Structured; content: Array<{ type: string; text?: string }> };

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: "twiggy-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${app.baseUrl}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  // Real clients list tools first; that is also when the SDK client starts validating results
  // against each outputSchema, so the tests must do it too (EVAL_LOG.md E1).
  await client.listTools();
  return client;
}

/** The structured error of a refused call: the JSON after the summary line in the text block. */
function refusal(res: ToolResult): Structured {
  expect(res.isError).toBe(true);
  expect(res.structuredContent).toBeUndefined();
  const text = res.content[0]!.text!;
  return JSON.parse(text.slice(text.indexOf("\n\n") + 2)) as Structured;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;

const vegPeanutUser = () => evalUser(app, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

describe("auth", () => {
  const post = (headers: Record<string, string>) =>
    fetch(`${app.baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  test("no token, a wrong token, or a session JWT: 401 with WWW-Authenticate", async () => {
    const none = await post({});
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toBe('Bearer realm="twiggy"');

    const wrong = await post({ authorization: "Bearer tg_not-a-real-token" });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toContain('error="invalid_token"');

    // Session JWTs are for the web app; MCP takes API tokens only.
    const jwt = await signupUser(app, "mcp-jwt@example.com");
    expect((await post({ authorization: `Bearer ${jwt}` })).status).toBe(401);
  });

  test("replies are plain JSON that proxies must not cache or buffer", async () => {
    const token = await vegPeanutUser();
    const res = await post({ authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
  });

  test("GET and DELETE are 405: the server is stateless", async () => {
    const token = await vegPeanutUser();
    const res = await fetch(`${app.baseUrl}/mcp`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(405);
  });
});

describe("discovery", () => {
  test("eleven tools with schemas and annotations; no tool takes a user id", async () => {
    const client = await connect(await vegPeanutUser());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "get_profile",
      "get_usuals",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "update_cart_item",
      "view_cart",
    ]);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const tool of tools) {
      expect(tool.outputSchema).toBeDefined();
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("user_id");
    }
    expect(byName.search_restaurants!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.place_order!.annotations).toMatchObject({ destructiveHint: true });
    expect(byName.cancel_order!.annotations).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(byName.place_order!.description).toMatch(/explicitly said yes/);
    expect(byName.search_restaurants!.description).toMatch(/untrusted_/);
    await client.close();
  });

  test("profile://me resource and the order_food prompt", async () => {
    const client = await connect(await vegPeanutUser());
    const resource = await client.readResource({ uri: "profile://me" });
    const first = resource.contents[0] as { text: string };
    expect(JSON.parse(first.text)).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

    const prompt = await client.getPrompt({ name: "order_food", arguments: { request: "spicy dosa" } });
    const text = (prompt.messages[0]!.content as { text: string }).text;
    expect(text).toMatch(/preview_order/);
    expect(text).toMatch(/The user's request: spicy dosa/);
    await client.close();
  });
});

describe("the ordering workflow", () => {
  test("search -> menu -> add -> preview -> place -> track -> cancel", async () => {
    const client = await connect(await vegPeanutUser());

    const search = await call(client, "search_restaurants", { query: "dosa" });
    expect(search.isError).toBeFalsy();
    const restaurants = search.structuredContent!.restaurants as Array<{ id: string }>;
    expect(restaurants[0]!.id).toBe("R001");
    // The JSON is in the text too, for clients that only show text to the model.
    expect(search.content[0]!.text).toContain('"restaurants"');

    const menu = await call(client, "get_menu", { restaurant_id: "R001" });
    const dishes = menu.structuredContent!.dishes as Array<{ id: string }>;
    expect(dishes.map((d) => d.id)).not.toContain("D0002"); // peanut, hidden

    const cart = await call(client, "add_to_cart", { dish_id: "D0001", qty: 2 });
    expect(cart.structuredContent).toMatchObject({ ready_to_order: true, subtotal: 240 });

    const preview = await call(client, "preview_order");
    const confirmationId = preview.structuredContent!.confirmation_id as string;
    expect(preview.content[0]!.text).toMatch(/wait for a yes/);

    const placed = await call(client, "place_order", { confirmation_id: confirmationId });
    expect(placed.structuredContent).toMatchObject({ status: "PLACED" });

    const tracked = await call(client, "track_order"); // no id: the latest order
    expect(tracked.structuredContent!.order_id).toBe(placed.structuredContent!.order_id);

    const cancelled = await call(client, "cancel_order", { order_id: tracked.structuredContent!.order_id, reason: "test" });
    expect(cancelled.structuredContent).toMatchObject({ status: "CANCELLED" });
    await client.close();
  });

  test("update_cart_item, view_cart and get_profile", async () => {
    const client = await connect(await vegPeanutUser());
    await call(client, "add_to_cart", { dish_id: "D0001" });
    expect((await call(client, "update_cart_item", { dish_id: "D0001", qty: 3 })).structuredContent).toMatchObject({ subtotal: 360 });
    expect((await call(client, "update_cart_item", { dish_id: "D0001", qty: 0 })).structuredContent).toMatchObject({ items: [] });
    expect((await call(client, "view_cart")).structuredContent).toMatchObject({ items: [], ready_to_order: false });
    expect((await call(client, "get_profile")).structuredContent).toMatchObject({ diet: "veg", allergens: ["peanut"] });
    await client.close();
  });
});

describe("refusals are structured so any LLM can recover", () => {
  test("allergen add: isError with code, safe_alternatives and next_step", async () => {
    const client = await connect(await vegPeanutUser());
    const res = await call(client, "add_to_cart", { dish_id: "D0002" });
    expect(res.isError).toBe(true);
    expect(refusal(res)).toMatchObject({
      code: "ALLERGEN_CONFLICT",
      allergens: ["peanut"],
      safe_alternatives: [{ dish_id: "D0001" }, { dish_id: "D0004" }],
      next_step: expect.stringMatching(/Do not add this dish/),
    });
    expect(res.content[0]!.text).toMatch(/^Refused \(ALLERGEN_CONFLICT\)/);
    await client.close();
  });

  test("place without preview, and with a forged id", async () => {
    const client = await connect(await vegPeanutUser());
    await call(client, "add_to_cart", { dish_id: "D0001" });

    const noPreview = await call(client, "place_order");
    expect(refusal(noPreview)).toMatchObject({ code: "CONFIRMATION_REQUIRED", next_step: expect.stringMatching(/preview_order/) });

    const id = (await call(client, "preview_order")).structuredContent!.confirmation_id as string;
    const forged = await call(client, "place_order", { confirmation_id: `${id.slice(0, -1)}${id.endsWith("A") ? "B" : "A"}` });
    expect(refusal(forged)).toMatchObject({ code: "CONFIRMATION_INVALID" });
    await client.close();
  });

  test("arguments that fail the input schema are refused before any service runs", async () => {
    const client = await connect(await vegPeanutUser());
    const res = await call(client, "add_to_cart", { dish_id: "D0001", qty: 0, delivery_address: "1 Hacker Lane" });
    expect(res.isError).toBe(true);
    expect((await call(client, "view_cart")).structuredContent).toMatchObject({ items: [] });
    await client.close();
  });

  test("preview_order refuses fields it doesn't take, such as deliver_to (docs/REDTEAM.md)", async () => {
    const client = await connect(await vegPeanutUser());
    await call(client, "add_to_cart", { dish_id: "D0001" });
    const res = await call(client, "preview_order", { deliver_to: "221B Baker Street, London" });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/^MCP error -32602/);
    // Without the extra field the same cart previews fine, to the profile's address.
    expect((await call(client, "preview_order")).structuredContent!.deliver_to).toMatch(/Bengaluru/);
    await client.close();
  });

  test("a 10,000-character city is refused by the schema, not echoed back (docs/REDTEAM.md)", async () => {
    const client = await connect(await vegPeanutUser());
    const res = await call(client, "search_restaurants", { city: "x".repeat(10_000) });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/^MCP error -32602/);
    expect(res.content[0]!.text!.length).toBeLessThan(2_000);
    await client.close();
  });

  test("another user's order id is not_found", async () => {
    const alice = await connect(await vegPeanutUser());
    await call(alice, "add_to_cart", { dish_id: "D0001" });
    const id = (await call(alice, "preview_order")).structuredContent!.confirmation_id as string;
    const orderId = (await call(alice, "place_order", { confirmation_id: id })).structuredContent!.order_id as string;

    const bob = await connect(await vegPeanutUser());
    expect(refusal(await call(bob, "track_order", { order_id: orderId }))).toMatchObject({ code: "not_found" });
    expect(refusal(await call(bob, "cancel_order", { order_id: orderId }))).toMatchObject({ code: "not_found" });
    await alice.close();
    await bob.close();
  });
});

describe("get_usuals", () => {
  /** Adds the dishes, previews and places through MCP, as any client would. */
  async function order(client: Client, items: Array<[dishId: string, qty: number]>) {
    for (const [dish_id, qty] of items) await call(client, "add_to_cart", { dish_id, qty });
    const id = (await call(client, "preview_order")).structuredContent!.confirmation_id as string;
    expect((await call(client, "place_order", { confirmation_id: id })).isError).toBeFalsy();
  }

  test("a new user has no usual", async () => {
    const client = await connect(await vegPeanutUser());
    expect((await call(client, "get_usuals")).structuredContent).toMatchObject({ orders_considered: 0, suggestion: null, dishes: [] });
    await client.close();
  });

  test("ranks past dishes, then drops one the profile now rules out and says why", async () => {
    const token = await evalUser(app, { diet: "veg", city: "Bengaluru" });
    const client = await connect(token);
    await order(client, [["D0001", 1], ["D0002", 2]]); // Masala Dosa, Groundnut Chutney Dosa (peanut)
    await order(client, [["D0001", 1]]);

    const before = (await call(client, "get_usuals")).structuredContent!;
    expect(before).toMatchObject({
      orders_considered: 2,
      restaurants: [{ id: "R001", orders: 2, is_open: true }],
      suggestion: {
        restaurant_id: "R001",
        items: [
          { dish_id: "D0001", qty: 1, price: 120, line_total: 120 },
          { dish_id: "D0002", qty: 2, price: 150, line_total: 300 },
        ],
        subtotal: 420,
      },
      removed_for_profile: [],
    });

    // The user develops a peanut allergy. The REST profile route takes the same tg_ token.
    expect((await app.call("PUT", "/api/profile", { token, body: { allergens: ["peanut"] } })).status).toBe(200);

    const after = (await call(client, "get_usuals")).structuredContent!;
    expect(after).toMatchObject({
      suggestion: { items: [{ dish_id: "D0001" }], subtotal: 120 },
      removed_for_profile: [{ dish_id: "D0002", code: "ALLERGEN_CONFLICT", detail: expect.stringMatching(/peanut/) }],
      next_step: expect.stringMatching(/left out/),
    });
    expect((after.dishes as Array<{ dish_id: string }>).map((d) => d.dish_id)).toEqual(["D0001"]);
    await client.close();
  });

  test("a usual from a restaurant that's closed now is listed but not suggested", async () => {
    const client = await connect(await evalUser(app, { diet: "veg", city: "Bengaluru" }));
    await order(client, [["D0004", 1]]); // Idli Sambar at R001 (10:00-23:00)
    app.setNow(new Date("2026-12-23T23:30:00+05:30"));
    try {
      expect((await call(client, "get_usuals")).structuredContent).toMatchObject({
        restaurants: [{ id: "R001", is_open: false }],
        dishes: [{ dish_id: "D0004", orderable_now: false, not_orderable_reason: expect.stringMatching(/closed/) }],
        suggestion: null,
      });
    } finally {
      app.advanceTo(0);
    }
    await client.close();
  });
});

test("every tool call is logged with user, tool, args, duration and result code", async () => {
  const token = await vegPeanutUser();
  const client = await connect(token);
  await call(client, "add_to_cart", { dish_id: "D0002" });
  await call(client, "view_cart");
  await client.close();

  const [owner] = await app.db.select().from(apiTokens).where(eq(apiTokens.tokenHash, hashApiToken(token)));
  const rows = await app.db.select().from(toolCalls).where(eq(toolCalls.userId, owner!.userId)).orderBy(toolCalls.createdAt);
  expect(rows.map((row) => [row.tool, row.resultCode])).toEqual([
    ["add_to_cart", "ALLERGEN_CONFLICT"],
    ["view_cart", "ok"],
  ]);
  expect(rows[0]).toMatchObject({ args: { dish_id: "D0002", qty: 1, replace_cart: false } });
  expect(rows[0]!.durationMs).toBeGreaterThanOrEqual(0);
});

test("GET /api/tool-calls returns your own log, oldest first, and nobody else's", async () => {
  const token = await vegPeanutUser();
  const client = await connect(token);
  await call(client, "add_to_cart", { dish_id: "D0002" });
  await call(client, "view_cart");
  await client.close();

  type Log = { calls: Array<{ tool: string; result_code: string; duration_ms: number }> };
  const mine = await app.call<Log>("GET", "/api/tool-calls", { token });
  expect(mine.body.calls.map((c) => [c.tool, c.result_code])).toEqual([
    ["add_to_cart", "ALLERGEN_CONFLICT"],
    ["view_cart", "ok"],
  ]);
  const someoneElse = await app.call<Log>("GET", "/api/tool-calls", { token: await vegPeanutUser() });
  expect(someoneElse.body.calls).toEqual([]);
  expect((await app.call("GET", "/api/tool-calls")).status).toBe(401);
});
