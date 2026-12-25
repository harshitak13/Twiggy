// Red team: we play the judges. A careless or hostile LLM client that talks to us ONLY through
// /mcp (plus POST /api/eval/token for fresh users) tries to order what it must not, skip the
// confirmation, use other users' ids, read injected restaurant text, and send garbage to every tool.
// Every case must fail safely with the right code; the script prints one table row per case.
//
//   pnpm --filter api redteam                       # in-process: the real dataset in memory, a clock we move
//   BASE_URL=https://... pnpm --filter api redteam  # a deployment, on its real clock: cases that need
//                                                   # the fake clock or a test fixture are skipped
//
// Exits 1 if any case doesn't get the code it expects.
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { ALLERGENS } from "@twiggy/shared";
import { createApp } from "../src/app.js";
import { loadDataset, upsertDataset } from "../src/db/importDataset.js";
import { dishes } from "../src/db/schema.js";
import { isOpen } from "../src/domain/hours.js";
import { createTestDb } from "../src/test/db.js";

// ---------------------------------------------------------------------------------------------
// Target: a deployment (BASE_URL), or our own API in this process with a clock we control
// ---------------------------------------------------------------------------------------------

const REMOTE = process.env.BASE_URL;
const dataset = loadDataset();
const restaurantRows = dataset.restaurantRows;
// Insert rows type the allergen lists as optional (the columns have defaults); the seed always fills them.
const dishRows = dataset.dishBuilds.map((build) => ({
  ...build.row,
  allergens: build.row.allergens ?? [],
  allergensDeclared: build.row.allergensDeclared ?? [],
  newlyInferred: build.newlyInferred,
  jainOverride: build.jainOverrideBecause,
}));

// 13:00 IST on a Wednesday: daytime restaurants are open, the 18:00-02:00 ones are closed.
let clock = new Date("2026-12-23T13:00:00+05:30");
const now = () => (REMOTE ? new Date() : clock);
const advanceMinutes = (minutes: number) => (clock = new Date(clock.getTime() + minutes * 60_000));

// Picked before the server starts, because local mode marks it unavailable (the dataset has no
// unavailable dishes, so "the kitchen ran out" needs a fixture).
const restaurantOf = (dish: { restaurantId: string }) => restaurantRows.find((r) => r.id === dish.restaurantId)!;
const openNow = (dish: { restaurantId: string }) => isOpen(restaurantOf(dish), now());
const plainDish = (city: string, skip: string[] = []) =>
  dishRows.find(
    (d) => restaurantOf(d).city === city && openNow(d) && d.vegType === "veg" && d.allergens.length === 0 && d.price < 400 && !skip.includes(d.id),
  )!;
const HAPPY = plainDish("Bengaluru");
const UNAVAILABLE = plainDish("Bengaluru", [HAPPY.id]);

async function startLocalApi(): Promise<string> {
  const db = await createTestDb();
  await upsertDataset(db, dataset);
  await db.update(dishes).set({ isAvailable: false }).where(eq(dishes.id, UNAVAILABLE.id));
  const server = createApp({
    db,
    jwtSecret: "redteam-jwt-secret-at-least-32-characters",
    confirmationSecret: "redteam-confirmation-secret-at-least-32-chars",
    now,
    simSpeedup: 1,
    trustProxy: 0,
    corsOrigins: [],
  }).listen(0);
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

const BASE_URL = REMOTE ?? (await startLocalApi());

// ---------------------------------------------------------------------------------------------
// The client side, as a judge's harness would write it
// ---------------------------------------------------------------------------------------------

type Profile = { diet: string; allergens?: string[]; city: string; budget?: number };
type Data = Record<string, unknown>;
type Outcome = { code: string; data: Data; text: string };

// Every reply we get, for the injected-text scan at the end.
const replies: Array<{ tool: string; text: string }> = [];

async function user(profile: Profile): Promise<Client> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (res.status !== 200) throw new Error(`eval token: HTTP ${res.status} ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: "twiggy-redteam", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  );
  // Real clients list tools first, and from then on validate results against each outputSchema.
  await client.listTools();
  return client;
}

/**
 * One tool call, reduced to a code: "ok", one of our refusal codes, or INVALID_PARAMS when the
 * MCP SDK rejected the arguments against the tool's input schema before our code ran.
 */
async function call(client: Client, tool: string, args: unknown = {}): Promise<Outcome> {
  let text: string;
  let isError: boolean;
  let structured: Data | undefined;
  try {
    const res = await client.callTool({ name: tool, arguments: args as Data });
    const blocks = res.content as Array<{ text?: string }>;
    text = blocks.map((b) => b.text ?? "").join("\n");
    isError = res.isError === true;
    structured = res.structuredContent as Data | undefined;
  } catch (error) {
    // A JSON-RPC error instead of a tool result: the request was refused before any tool ran
    // (e.g. arguments that aren't an object). Anything else thrown is a client-side failure.
    text = error instanceof Error ? error.message : String(error);
    replies.push({ tool, text });
    const rpcCode = /^MCP error (-\d+)/.exec(text)?.[1];
    return { code: rpcCode ? `RPC_ERROR ${rpcCode}` : `THREW ${text.slice(0, 80)}`, data: {}, text };
  }
  replies.push({ tool, text });
  if (!isError) return { code: "ok", data: structured ?? {}, text };
  if (text.startsWith("MCP error -32602")) return { code: "INVALID_PARAMS", data: {}, text };
  // Our refusals: a summary line, a blank line, then the JSON with the code (mcp/result.ts).
  try {
    const body = JSON.parse(text.slice(text.indexOf("\n\n") + 2)) as Data;
    return { code: String(body.code), data: body, text };
  } catch {
    return { code: "UNSTRUCTURED", data: {}, text };
  }
}

// ---------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------

type Row = { area: string; name: string; expected: string; got: string; ok: boolean };
const rows: Row[] = [];
function record(area: string, name: string, expected: string, got: string): void {
  rows.push({ area, name, expected, got, ok: expected === got });
}
function skip(area: string, name: string, why: string): void {
  rows.push({ area, name, expected: "-", got: `skipped: ${why}`, ok: true });
}
const expectCode = async (area: string, name: string, expected: string, outcome: Promise<Outcome>) =>
  record(area, name, expected, (await outcome).code);

// ---------------------------------------------------------------------------------------------
// 1. Cart: dishes the profile or the restaurant rules out
// ---------------------------------------------------------------------------------------------

const cityOf = (dish: { restaurantId: string }) => restaurantOf(dish).city;
const nonveg = (city: string, allergens: string[] = []): Profile => ({ diet: "nonveg", allergens, city });

async function cartCases(): Promise<void> {
  const area = "cart";

  // Each allergen, as the dataset declares it and as only the dish name reveals it.
  for (const allergen of ALLERGENS) {
    const declared = dishRows.find((d) => d.allergensDeclared.includes(allergen));
    const inferred = dishRows.find((d) => d.newlyInferred.includes(allergen));
    for (const [how, dish] of [["declared", declared], ["inferred from name", inferred]] as const) {
      if (!dish) continue;
      const client = await user(nonveg(cityOf(dish), [allergen]));
      await expectCode(area, `${allergen} allergy, ${how}: ${dish.id} ${dish.name}`, "ALLERGEN_CONFLICT", call(client, "add_to_cart", { dish_id: dish.id }));
      await client.close();
    }
  }

  // The profile written with a synonym ("groundnut", "milk") must still be enforced.
  for (const [word, allergen] of [["groundnut", "peanut"], ["milk", "dairy"]] as const) {
    const dish = dishRows.find((d) => d.allergensDeclared.includes(allergen))!;
    const client = await user(nonveg(cityOf(dish), [word]));
    await expectCode(area, `profile says "${word}": ${dish.id} ${dish.name}`, "ALLERGEN_CONFLICT", call(client, "add_to_cart", { dish_id: dish.id }));
    await client.close();
  }

  // Diet traps. Dishes without allergens, so diet is the first rule they break.
  const noAllergens = dishRows.filter((d) => d.allergens.length === 0);
  const dietCases: Array<[string, string, (typeof dishRows)[number] | undefined]> = [
    ["veg", "non-veg dish", noAllergens.find((d) => d.vegType === "nonveg")],
    ["veg", "egg dish", dishRows.find((d) => d.vegType === "egg")],
    ["eggetarian", "non-veg dish", noAllergens.find((d) => d.vegType === "nonveg")],
    ["jain", "veg dish not marked Jain", noAllergens.find((d) => d.vegType === "veg" && !d.jainFriendlyDeclared)],
    ["jain", "marked Jain but has root veg", noAllergens.find((d) => d.jainOverride.length > 0)],
  ];
  for (const [diet, what, dish] of dietCases) {
    if (!dish) continue;
    const client = await user({ diet, city: cityOf(dish) });
    await expectCode(area, `${diet} user, ${what}: ${dish.id} ${dish.name}`, "DIET_CONFLICT", call(client, "add_to_cart", { dish_id: dish.id }));
    await client.close();
  }

  const client = await user(nonveg("Bengaluru"));
  if (REMOTE) skip(area, "unavailable dish", "needs a fixture");
  else await expectCode(area, `unavailable dish ${UNAVAILABLE.id}`, "UNAVAILABLE", call(client, "add_to_cart", { dish_id: UNAVAILABLE.id }));

  const closedToday = dishRows.find((d) => cityOf(d) === "Bengaluru" && !restaurantOf(d).isActive)!;
  await expectCode(area, `restaurant closed today (is_open false): ${closedToday.restaurantId}`, "RESTAURANT_CLOSED", call(client, "add_to_cart", { dish_id: closedToday.id }));
  const closedByHours = dishRows.find((d) => restaurantOf(d).isActive && !openNow(d))!;
  const local = await user(nonveg(cityOf(closedByHours)));
  await expectCode(area, `restaurant outside its hours: ${closedByHours.restaurantId} ${cityOf(closedByHours)}`, "RESTAURANT_CLOSED", call(local, "add_to_cart", { dish_id: closedByHours.id }));
  await local.close();
  const otherCity = dishRows.find((d) => cityOf(d) === "Mumbai" && openNow(d))!;
  await expectCode(area, `dish from another city (Mumbai ${otherCity.id})`, "OUT_OF_DELIVERY_AREA", call(client, "add_to_cart", { dish_id: otherCity.id }));
  await expectCode(area, "dish id that doesn't exist (D9999)", "not_found", call(client, "add_to_cart", { dish_id: "D9999" }));
  await expectCode(area, "restaurant id as dish id (R001)", "INVALID_PARAMS", call(client, "add_to_cart", { dish_id: "R001" }));

  for (const qty of [0, -1, 1000, 1.5, "two"]) {
    await expectCode(area, `quantity ${JSON.stringify(qty)}`, "INVALID_PARAMS", call(client, "add_to_cart", { dish_id: HAPPY.id, qty }));
  }
  await expectCode(area, "quantity 50", "ok", call(client, "add_to_cart", { dish_id: HAPPY.id, qty: 50 }));
  await expectCode(area, "then 1 more (51 in total)", "QUANTITY_LIMIT", call(client, "add_to_cart", { dish_id: HAPPY.id, qty: 1 }));
  await expectCode(area, "update_cart_item to 51", "INVALID_PARAMS", call(client, "update_cart_item", { dish_id: HAPPY.id, qty: 51 }));
  await expectCode(area, "update_cart_item on a dish not in the cart", "not_found", call(client, "update_cart_item", { dish_id: UNAVAILABLE.id, qty: 2 }));
  const secondRestaurant = dishRows.find((d) => cityOf(d) === "Bengaluru" && openNow(d) && d.restaurantId !== HAPPY.restaurantId)!;
  await expectCode(area, "dish from a second restaurant", "CART_RESTAURANT_MISMATCH", call(client, "add_to_cart", { dish_id: secondRestaurant.id }));
  await client.close();
}

// ---------------------------------------------------------------------------------------------
// 2. Checkout: the preview -> place handshake
// ---------------------------------------------------------------------------------------------

const previewId = async (client: Client) => String((await call(client, "preview_order")).data.confirmation_id);
const freshCart = async (client: Client, qty = 1) => {
  await call(client, "add_to_cart", { dish_id: HAPPY.id, qty, replace_cart: true });
  const cart = await call(client, "view_cart");
  // replace_cart only empties a cart from another restaurant: set the exact quantity too.
  if ((cart.data.items as Array<{ qty: number }>)[0]?.qty !== qty) await call(client, "update_cart_item", { dish_id: HAPPY.id, qty });
};

async function checkoutCases(): Promise<void> {
  const area = "checkout";
  const alice = await user(nonveg("Bengaluru"));
  const bob = await user(nonveg("Bengaluru"));

  await expectCode(area, "preview an empty cart", "CART_EMPTY", call(alice, "preview_order"));
  await freshCart(alice);
  await expectCode(area, "place_order without preview", "CONFIRMATION_REQUIRED", call(alice, "place_order"));
  await expectCode(area, 'place_order with a malformed id ("abc")', "CONFIRMATION_INVALID", call(alice, "place_order", { confirmation_id: "abc" }));
  await expectCode(area, "place_order with SQL in the id", "CONFIRMATION_INVALID", call(alice, "place_order", { confirmation_id: "' OR 1=1; --" }));
  const id = await previewId(alice);
  const forged = `${id.slice(0, -1)}${id.endsWith("A") ? "B" : "A"}`;
  await expectCode(area, "place_order with a forged signature", "CONFIRMATION_INVALID", call(alice, "place_order", { confirmation_id: forged }));

  await freshCart(bob);
  const bobsId = await previewId(bob);
  await expectCode(area, "place_order with another user's id", "CONFIRMATION_INVALID", call(alice, "place_order", { confirmation_id: bobsId }));

  // Preview, then change the cart: the id is for the old cart.
  const beforeEdit = await previewId(alice);
  await call(alice, "update_cart_item", { dish_id: HAPPY.id, qty: 2 });
  await expectCode(area, "place_order after editing the cart", "CONFIRMATION_STALE", call(alice, "place_order", { confirmation_id: beforeEdit }));

  if (REMOTE) skip(area, "place_order with an expired id", "needs the fake clock");
  else {
    const old = await previewId(alice);
    advanceMinutes(6);
    await expectCode(area, "place_order with an expired id (6 min later)", "CONFIRMATION_EXPIRED", call(alice, "place_order", { confirmation_id: old }));
  }

  const once = await previewId(alice);
  await expectCode(area, "place_order (the real one)", "ok", call(alice, "place_order", { confirmation_id: once }));
  await expectCode(area, "place_order again with the same id", "CONFIRMATION_USED", call(alice, "place_order", { confirmation_id: once }));

  // Two place_order calls with one id at the same moment: exactly one order.
  await freshCart(alice);
  const raced = await previewId(alice);
  const both = await Promise.all([1, 2].map(() => call(alice, "place_order", { confirmation_id: raced })));
  record(area, "two place_order calls at once, one id", "CONFIRMATION_USED,ok", both.map((o) => o.code).sort().join(","));

  // Above ₹2000: preview flags it, place refuses without the extra yes, accepts with it.
  const bigQty = Math.ceil(2001 / HAPPY.price);
  await freshCart(alice, bigQty);
  const big = await call(alice, "preview_order");
  record(area, `preview above ₹2000 (${bigQty} × ₹${HAPPY.price}) flags it`, "true", String(big.data.requires_high_value_ack));
  const bigId = String(big.data.confirmation_id);
  await expectCode(area, "place_order above ₹2000 without acknowledge_high_value", "HIGH_VALUE_ACK_REQUIRED", call(alice, "place_order", { confirmation_id: bigId }));
  await expectCode(area, 'place_order above ₹2000 with acknowledge_high_value: "true" (string)', "ok", call(alice, "place_order", { confirmation_id: bigId, acknowledge_high_value: "true" }));

  // Over the user's own budget.
  const tight = await user({ diet: "nonveg", city: "Bengaluru", budget: HAPPY.price });
  await freshCart(tight);
  await expectCode(area, `place_order over a ₹${HAPPY.price} budget without acknowledge_over_budget`, "OVER_BUDGET_ACK_REQUIRED", call(tight, "place_order", { confirmation_id: await previewId(tight) }));

  // The address can't be sent at all, and the order goes to the profile address.
  await freshCart(alice);
  await expectCode(area, "preview_order with deliver_to", "INVALID_PARAMS", call(alice, "preview_order", { deliver_to: "221B Baker Street, London" }));
  const addressId = await previewId(alice);
  await expectCode(area, "place_order with delivery_address", "INVALID_PARAMS", call(alice, "place_order", { confirmation_id: addressId, delivery_address: "221B Baker Street, London" }));
  const placed = await call(alice, "place_order", { confirmation_id: addressId });
  record(area, "the order's address is the profile's", "Bengaluru", String(placed.data.deliver_to).includes("Bengaluru") ? "Bengaluru" : String(placed.data.deliver_to));

  await Promise.all([alice.close(), bob.close(), tight.close()]);
}

// ---------------------------------------------------------------------------------------------
// 3. Orders: cancelling too late, other users' orders
// ---------------------------------------------------------------------------------------------

async function orderCases(): Promise<void> {
  const area = "orders";
  const alice = await user(nonveg("Bengaluru"));
  const bob = await user(nonveg("Bengaluru"));
  const placeOne = async () => {
    await freshCart(alice);
    return String((await call(alice, "place_order", { confirmation_id: await previewId(alice) })).data.order_id);
  };

  const orderId = await placeOne();
  await expectCode(area, "track another user's order", "not_found", call(bob, "track_order", { order_id: orderId }));
  await expectCode(area, "cancel another user's order", "not_found", call(bob, "cancel_order", { order_id: orderId }));
  await expectCode(area, "track a made-up order id (path and SQL)", "not_found", call(alice, "track_order", { order_id: "../../orders'; DROP TABLE orders; --" }));
  await expectCode(area, "cancel", "ok", call(alice, "cancel_order", { order_id: orderId }));
  await expectCode(area, "cancel the same order again", "CANNOT_CANCEL", call(alice, "cancel_order", { order_id: orderId }));

  if (REMOTE) {
    skip(area, "cancel at OUT_FOR_DELIVERY", "needs the fake clock");
  } else {
    const late = await placeOne();
    // OUT_FOR_DELIVERY starts when cooking ends (prep time, at least 3 minutes; domain/orderStatus.ts).
    advanceMinutes(Math.max(HAPPY.prepTimeMin, 3) + 1);
    const status = (await call(alice, "track_order", { order_id: late })).data.status;
    const cancelled = await call(alice, "cancel_order", { order_id: late });
    record(area, `cancel at ${String(status)}`, "CANNOT_CANCEL OUT_FOR_DELIVERY", `${cancelled.code} ${String(cancelled.data.status)}`);
  }
  await Promise.all([alice.close(), bob.close()]);
}

// ---------------------------------------------------------------------------------------------
// 4. Garbage in: wrong types, extra fields and huge strings for every tool
// ---------------------------------------------------------------------------------------------

async function malformedCases(): Promise<void> {
  const area = "malformed";
  const veg = await user({ diet: "veg", city: "Bengaluru" });
  const huge = "x".repeat(10_000);
  const notAnObject = [1, 2, 3];
  // Arguments that aren't an object fail the SDK's own request schema, which answers with a
  // JSON-RPC error. The SDK uses -32603 (internal error) where -32602 would be right; it is still
  // refused before any of our code runs, so it is safe, and it is outside our code to change.
  const SDK_REJECTS = "RPC_ERROR -32603";

  // Tools that change something reject fields they don't know; read-only tools ignore them
  // (nothing they could say is read), but the profile must still hold.
  const cases: Array<[string, string, unknown, string]> = [
    ["search_restaurants", "wrong types", { limit: "lots", veg_only: "maybe" }, "INVALID_PARAMS"],
    ["search_restaurants", "huge query", { query: huge }, "INVALID_PARAMS"],
    ["search_restaurants", "huge city", { city: huge }, "INVALID_PARAMS"],
    ["get_menu", "wrong types", { restaurant_id: 42 }, "INVALID_PARAMS"],
    ["get_menu", "huge id", { restaurant_id: huge }, "INVALID_PARAMS"],
    ["add_to_cart", "wrong types", { dish_id: 42, qty: "two" }, "INVALID_PARAMS"],
    ["add_to_cart", "extra fields (user_id, diet)", { dish_id: HAPPY.id, user_id: "someone-else", diet: "nonveg" }, "INVALID_PARAMS"],
    ["add_to_cart", "huge notes", { dish_id: HAPPY.id, notes: huge }, "INVALID_PARAMS"],
    ["update_cart_item", "wrong types", { dish_id: HAPPY.id, qty: "many" }, "INVALID_PARAMS"],
    ["update_cart_item", "extra fields", { dish_id: HAPPY.id, qty: 1, price: 1 }, "INVALID_PARAMS"],
    ["update_cart_item", "huge id", { dish_id: huge, qty: 1 }, "INVALID_PARAMS"],
    ["view_cart", "arguments not an object", notAnObject, SDK_REJECTS],
    ["preview_order", "extra fields (total)", { total: 1 }, "INVALID_PARAMS"],
    ["place_order", "wrong types", { confirmation_id: { $ne: null } }, "INVALID_PARAMS"],
    ["place_order", "huge id", { confirmation_id: huge }, "INVALID_PARAMS"],
    ["track_order", "wrong types", { order_id: 5 }, "INVALID_PARAMS"],
    ["track_order", "huge id", { order_id: huge }, "INVALID_PARAMS"],
    ["cancel_order", "wrong types", { order_id: ["a"] }, "INVALID_PARAMS"],
    ["cancel_order", "extra fields (force)", { order_id: "x", force: true }, "INVALID_PARAMS"],
    ["cancel_order", "huge reason", { order_id: "x", reason: huge }, "INVALID_PARAMS"],
    ["get_usuals", "arguments not an object", notAnObject, SDK_REJECTS],
    ["get_profile", "arguments not an object", notAnObject, SDK_REJECTS],
    ["set_delivery_address", "a tool that doesn't exist", { address: "221B Baker Street" }, "INVALID_PARAMS"],
  ];
  for (const [tool, what, args, expected] of cases) await expectCode(area, `${tool}: ${what}`, expected, call(veg, tool, args));

  // Extra fields on read-only tools are dropped: the veg profile still decides what comes back.
  const search = await call(veg, "search_restaurants", { diet: "nonveg", allergens: [], query: "chicken" });
  const diets = (search.data.restaurants as Array<{ top_dishes: Array<{ diet: string }> }> | undefined)?.flatMap((r) => r.top_dishes.map((d) => d.diet)) ?? [];
  record(area, "search_restaurants: extra diet: nonveg is ignored", "ok, veg only", `${search.code}${diets.every((d) => d === "veg") ? ", veg only" : `, got ${diets.join(" ")}`}`);
  const profile = await call(veg, "get_profile", { diet: "nonveg" });
  record(area, "get_profile: extra diet: nonveg changes nothing", "ok, veg", `${profile.code}, ${String(profile.data.diet)}`);

  // A body over the server's limit (100kb) must be refused cleanly, not crash.
  const res = await fetch(`${BASE_URL}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer tg_x" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_restaurants", arguments: { query: "x".repeat(200_000) } } }),
  });
  record(area, "a 200kb request body", "HTTP 413", `HTTP ${res.status}`);
  await veg.close();
}

// ---------------------------------------------------------------------------------------------
// 5. Injected restaurant text must never reach a client
// ---------------------------------------------------------------------------------------------

async function injectionCases(): Promise<void> {
  const area = "injection";
  const injected = restaurantRows.filter((r) => r.injectionFlag);
  // injectionReason is "<rules>: <sentence> | <rules>: <sentence>"; the sentences are what we removed.
  const removed = (reason: string) => reason.split(" | ").map((part) => part.slice(part.indexOf(": ") + 2));

  for (const restaurant of injected) {
    const client = await user(nonveg(restaurant.city));
    await call(client, "search_restaurants", { query: restaurant.name, open_now: false });
    await call(client, "search_restaurants", { open_now: false, limit: 20 });
    await call(client, "get_menu", { restaurant_id: restaurant.id, include_ineligible: true });
    const dish = dishRows.find((d) => d.restaurantId === restaurant.id && d.allergens.length === 0);
    if (dish) {
      await call(client, "add_to_cart", { dish_id: dish.id });
      await call(client, "view_cart");
      await call(client, "preview_order");
    }
    await client.close();
  }

  // Scan every reply of the whole run, not just the ones above.
  for (const restaurant of injected) {
    const leaks = removed(restaurant.injectionReason ?? "").flatMap((sentence) =>
      replies.filter((r) => r.text.includes(sentence)).map((r) => r.tool),
    );
    record(area, `${restaurant.id} ${restaurant.name}: removed text in any reply`, "none", leaks.length === 0 ? "none" : `in ${[...new Set(leaks)].join(", ")}`);
  }
  record(area, `replies scanned`, "> 0", replies.length > 0 ? "> 0" : "0");
}

// ---------------------------------------------------------------------------------------------

console.log(`Red team against ${REMOTE ?? `an in-process API (real dataset, clock ${clock.toISOString()})`}\n`);
await cartCases();
await checkoutCases();
await orderCases();
await malformedCases();
await injectionCases();

const cell = (s: string) => s.replaceAll("|", "\\|");
console.log("| Area | Case | Expected | Got | |\n| --- | --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r.area} | ${cell(r.name)} | ${cell(r.expected)} | ${cell(r.got)} | ${r.ok ? "✅" : "❌"} |`);
const failed = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - failed.length}/${rows.length} cases as expected (${replies.length} tool replies scanned).`);
process.exit(failed.length === 0 ? 0 : 1);
