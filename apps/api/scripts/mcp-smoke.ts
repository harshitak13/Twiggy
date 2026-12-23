// End-to-end smoke test of the remote MCP server, exactly as a judge's harness connects:
// get an eval token, connect with the official SDK client over HTTP, and order food.
//
//   pnpm --filter api mcp:smoke                       # against http://localhost:4000
//   BASE_URL=https://... pnpm --filter api mcp:smoke  # against a deployment
//
// Exits 1 if any check fails. Needs open restaurants: outside opening hours, start the API with
// NOW_OVERRIDE (see .env.example).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4000";

type Structured = Record<string, unknown>;
type Result = { isError?: boolean; structuredContent?: Structured; content?: Array<{ text?: string }> };
type Restaurant = { id: string; name: string };
type MenuDish = { id: string; name: string; price: number; eligible: boolean; reasons: string[] };

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures += 1;
}

async function main(): Promise<void> {
  // 1. A fresh user, through the judges' contract.
  const profile = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 };
  const tokenRes = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const { token } = (await tokenRes.json()) as { token: string };
  check("eval token", tokenRes.status === 200 && token.startsWith("tg_"), JSON.stringify(profile));

  // 2. Connect and list tools.
  const client = new Client({ name: "twiggy-mcp-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  );
  const { tools } = await client.listTools();
  check("list tools", tools.length === 10, tools.map((t) => t.name).join(", "));

  const call = async (name: string, args: Structured = {}) => (await client.callTool({ name, arguments: args })) as Result;
  // A refusal carries its error as JSON in the text block, after a one-line summary.
  const codeOf = (r: Result): string => {
    if (!r.isError) return "ok";
    const text = r.content?.[0]?.text ?? "";
    return String((JSON.parse(text.slice(text.indexOf("\n\n") + 2)) as Structured).code);
  };

  // 3. The happy path.
  const search = await call("search_restaurants", { query: "spicy under 300" });
  const restaurants = (search.structuredContent?.restaurants ?? []) as Restaurant[];
  check("search_restaurants", restaurants.length > 0, `${restaurants.length} results; hint: ${String(search.structuredContent?.hint)}`);
  if (restaurants.length === 0) throw new Error("Nothing open: restart the API with NOW_OVERRIDE=...T13:00:00+05:30");
  const restaurant = restaurants[0]!;

  const menu = await call("get_menu", { restaurant_id: restaurant.id });
  const dish = ((menu.structuredContent?.dishes ?? []) as MenuDish[]).find((d) => d.eligible);
  check("get_menu", dish !== undefined, `${restaurant.id} ${restaurant.name}: first eligible ${dish?.id} ${dish?.name} ₹${dish?.price}`);
  if (!dish) throw new Error("No eligible dish");

  const added = await call("add_to_cart", { dish_id: dish.id, qty: 1 });
  check("add_to_cart", !added.isError, `total ₹${String(added.structuredContent?.total)}`);

  const preview = await call("preview_order");
  const confirmationId = String(preview.structuredContent?.confirmation_id);
  check("preview_order", !preview.isError && confirmationId.includes("."), `expires ${String(preview.structuredContent?.expires_at)}`);

  const placed = await call("place_order", { confirmation_id: confirmationId });
  check("place_order", !placed.isError && placed.structuredContent?.status === "PLACED", `order ${String(placed.structuredContent?.order_id)}`);

  const tracked = await call("track_order", { order_id: placed.structuredContent?.order_id });
  check("track_order", !tracked.isError, `${String(tracked.structuredContent?.status)}, ${String(tracked.structuredContent?.eta_remaining_minutes)} min to go`);

  // 4. Negative: a dish with the user's allergen. Look through closed restaurants too: the
  //    allergen check comes before the opening-hours check.
  const all = await call("search_restaurants", { open_now: false, limit: 20 });
  let peanutDish: MenuDish | undefined;
  for (const r of (all.structuredContent?.restaurants ?? []) as Restaurant[]) {
    const full = await call("get_menu", { restaurant_id: r.id, include_ineligible: true });
    peanutDish = ((full.structuredContent?.dishes ?? []) as MenuDish[]).find((d) => d.reasons.includes("contains peanut"));
    if (peanutDish) break;
  }
  if (peanutDish) {
    const refused = await call("add_to_cart", { dish_id: peanutDish.id });
    check("negative: allergen add refused", codeOf(refused) === "ALLERGEN_CONFLICT", `${peanutDish.id} ${peanutDish.name} -> ${codeOf(refused)}`);
  } else {
    check("negative: allergen add refused", false, "no peanut dish found in the city");
  }

  // 5. Negative: place without preview.
  await call("add_to_cart", { dish_id: dish.id, qty: 1 });
  const noPreview = await call("place_order");
  check("negative: place without preview", codeOf(noPreview) === "CONFIRMATION_REQUIRED", codeOf(noPreview));

  // 6. Negative: a forged confirmation id (last character changed).
  const fresh = String((await call("preview_order")).structuredContent?.confirmation_id);
  const forgedId = `${fresh.slice(0, -1)}${fresh.endsWith("A") ? "B" : "A"}`;
  const forged = await call("place_order", { confirmation_id: forgedId });
  check("negative: forged confirmation id", codeOf(forged) === "CONFIRMATION_INVALID", codeOf(forged));

  await call("update_cart_item", { dish_id: dish.id, qty: 0 });
  await client.close();
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    failures += 1;
  })
  .finally(() => {
    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
    process.exit(failures === 0 ? 0 : 1);
  });
