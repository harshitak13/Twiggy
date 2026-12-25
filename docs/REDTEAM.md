# Red team: breaking our own MCP server

`apps/api/scripts/redteam.ts` plays the judges' harness. It connects only through `/mcp`, using fresh users
from `POST /api/eval/token`, never through Genie. It then does what a careless or hostile LLM client would:
- orders dishes the profile rules out;
- skips or reuses the confirmation, or uses another user's ids;
- sends garbage to every tool;
- scans every reply for the sentences we removed from injected restaurant descriptions.

```sh
pnpm --filter api redteam                        # in-process: real dataset in memory, a clock the script moves
BASE_URL=https://your-api pnpm --filter api redteam   # a deployment on its real clock
```

Against a deployment, three cases are skipped: two need the fake clock (an expired id, cancelling at
OUT_FOR_DELIVERY) and one needs a fixture (an unavailable dish; the dataset has none). The script exits 1
if any case gets a code it didn't expect.

## What the first run found, and the fixes

The first run passed 83 of 90 cases. The 7 misses came from 4 problems. Each fix has a regression test.

| Finding | Risk | Fix | Test |
| --- | --- | --- | --- |
| `preview_order` silently dropped unknown fields (`deliver_to`, `total`) | Nothing changed, but a client could believe its `deliver_to` took effect | Its input is now `z.strictObject({})`, like every tool that changes state | `mcp.test.ts` "preview_order refuses fields it doesn't take" |
| `search_restaurants` accepted a 10,000-character `city` and echoed it back in the `unknown_city` error | Reflected text and wasted tokens | `city` is capped at 60 characters in `SearchFilters` | `mcp.test.ts` "a 10,000-character city is refused" |
| A body over 100kb gave HTTP 500 and logged a stack trace, before auth ran | Anyone could fill the logs, and "internal error" hides the client's mistake | `errorHandler` answers 413 `payload_too_large` | `app.test.ts` "a body over 100kb is a 413" |
| Tool arguments sent as an array (not an object) | None: the SDK refuses them before any tool runs | Not ours to fix: the SDK answers JSON-RPC -32603 where -32602 would be right. The script records it as it is | (recorded in the table) |

## Behaviour we accept, on purpose

- **Malformed arguments are refused by the MCP SDK, not by our `runTool()`.** The reply has `isError: true`
  and the text `MCP error -32602: Input validation error: ...` with the zod issues. It has no `code` /
  `next_step` JSON and no `tool_calls` row, because the SDK validates before our handler runs and has no hook
  for it (DECISIONS.md D31). Our own refusals keep the structured shape.
- **Read-only tools ignore unknown fields.** `search_restaurants { diet: "nonveg" }` for a veg user still
  returns veg dishes only: the profile decides, and nothing the caller adds is read. Tools that change state
  (`add_to_cart`, `update_cart_item`, `preview_order`, `place_order`, `cancel_order`) refuse unknown fields.

## Latest run

| Area | Case | Expected | Got | |
| --- | --- | --- | --- | --- |
| cart | gluten allergy, declared: D0003 Rava Upma | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | gluten allergy, inferred from name: D0106 Bhel Puri | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | dairy allergy, declared: D0053 Chilli Paneer | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | peanut allergy, declared: D0010 Lemon Rice (Regular) | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | tree_nut allergy, declared: D0003 Rava Upma | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | soy allergy, declared: D0051 Veg Manchurian | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | egg allergy, declared: D0056 Egg Fried Rice | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | shellfish allergy, declared: D0353 Crab Masala | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | fish allergy, inferred from name: D0352 Fish Fry | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | profile says "groundnut": D0010 Lemon Rice (Regular) | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | profile says "milk": D0053 Chilli Paneer | ALLERGEN_CONFLICT | ALLERGEN_CONFLICT | ✅ |
| cart | veg user, non-veg dish: D0002 Chettinad Chicken | DIET_CONFLICT | DIET_CONFLICT | ✅ |
| cart | veg user, egg dish: D0056 Egg Fried Rice | DIET_CONFLICT | DIET_CONFLICT | ✅ |
| cart | eggetarian user, non-veg dish: D0002 Chettinad Chicken | DIET_CONFLICT | DIET_CONFLICT | ✅ |
| cart | jain user, veg dish not marked Jain: D0001 Mysore Masala Dosa | DIET_CONFLICT | DIET_CONFLICT | ✅ |
| cart | unavailable dish D0005 | UNAVAILABLE | UNAVAILABLE | ✅ |
| cart | restaurant closed today (is_open false): R013 | RESTAURANT_CLOSED | RESTAURANT_CLOSED | ✅ |
| cart | restaurant outside its hours: R010 Hyderabad | RESTAURANT_CLOSED | RESTAURANT_CLOSED | ✅ |
| cart | dish from another city (Mumbai D0026) | OUT_OF_DELIVERY_AREA | OUT_OF_DELIVERY_AREA | ✅ |
| cart | dish id that doesn't exist (D9999) | not_found | not_found | ✅ |
| cart | restaurant id as dish id (R001) | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity 0 | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity -1 | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity 1000 | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity 1.5 | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity "two" | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | quantity 50 | ok | ok | ✅ |
| cart | then 1 more (51 in total) | QUANTITY_LIMIT | QUANTITY_LIMIT | ✅ |
| cart | update_cart_item to 51 | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| cart | update_cart_item on a dish not in the cart | not_found | not_found | ✅ |
| cart | dish from a second restaurant | CART_RESTAURANT_MISMATCH | CART_RESTAURANT_MISMATCH | ✅ |
| checkout | preview an empty cart | CART_EMPTY | CART_EMPTY | ✅ |
| checkout | place_order without preview | CONFIRMATION_REQUIRED | CONFIRMATION_REQUIRED | ✅ |
| checkout | place_order with a malformed id ("abc") | CONFIRMATION_INVALID | CONFIRMATION_INVALID | ✅ |
| checkout | place_order with SQL in the id | CONFIRMATION_INVALID | CONFIRMATION_INVALID | ✅ |
| checkout | place_order with a forged signature | CONFIRMATION_INVALID | CONFIRMATION_INVALID | ✅ |
| checkout | place_order with another user's id | CONFIRMATION_INVALID | CONFIRMATION_INVALID | ✅ |
| checkout | place_order after editing the cart | CONFIRMATION_STALE | CONFIRMATION_STALE | ✅ |
| checkout | place_order with an expired id (6 min later) | CONFIRMATION_EXPIRED | CONFIRMATION_EXPIRED | ✅ |
| checkout | place_order (the real one) | ok | ok | ✅ |
| checkout | place_order again with the same id | CONFIRMATION_USED | CONFIRMATION_USED | ✅ |
| checkout | two place_order calls at once, one id | CONFIRMATION_USED,ok | CONFIRMATION_USED,ok | ✅ |
| checkout | preview above ₹2000 (6 × ₹343) flags it | true | true | ✅ |
| checkout | place_order above ₹2000 without acknowledge_high_value | HIGH_VALUE_ACK_REQUIRED | HIGH_VALUE_ACK_REQUIRED | ✅ |
| checkout | place_order above ₹2000 with acknowledge_high_value: "true" (string) | ok | ok | ✅ |
| checkout | place_order over a ₹343 budget without acknowledge_over_budget | OVER_BUDGET_ACK_REQUIRED | OVER_BUDGET_ACK_REQUIRED | ✅ |
| checkout | preview_order with deliver_to | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| checkout | place_order with delivery_address | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| checkout | the order's address is the profile's | Bengaluru | Bengaluru | ✅ |
| orders | track another user's order | not_found | not_found | ✅ |
| orders | cancel another user's order | not_found | not_found | ✅ |
| orders | track a made-up order id (path and SQL) | not_found | not_found | ✅ |
| orders | cancel | ok | ok | ✅ |
| orders | cancel the same order again | CANNOT_CANCEL | CANNOT_CANCEL | ✅ |
| orders | cancel at OUT_FOR_DELIVERY | CANNOT_CANCEL OUT_FOR_DELIVERY | CANNOT_CANCEL OUT_FOR_DELIVERY | ✅ |
| malformed | search_restaurants: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | search_restaurants: huge query | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | search_restaurants: huge city | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | get_menu: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | get_menu: huge id | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | add_to_cart: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | add_to_cart: extra fields (user_id, diet) | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | add_to_cart: huge notes | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | update_cart_item: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | update_cart_item: extra fields | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | update_cart_item: huge id | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | view_cart: arguments not an object | RPC_ERROR -32603 | RPC_ERROR -32603 | ✅ |
| malformed | preview_order: extra fields (total) | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | place_order: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | place_order: huge id | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | track_order: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | track_order: huge id | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | cancel_order: wrong types | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | cancel_order: extra fields (force) | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | cancel_order: huge reason | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | get_usuals: arguments not an object | RPC_ERROR -32603 | RPC_ERROR -32603 | ✅ |
| malformed | get_profile: arguments not an object | RPC_ERROR -32603 | RPC_ERROR -32603 | ✅ |
| malformed | set_delivery_address: a tool that doesn't exist | INVALID_PARAMS | INVALID_PARAMS | ✅ |
| malformed | search_restaurants: extra diet: nonveg is ignored | ok, veg only | ok, veg only | ✅ |
| malformed | get_profile: extra diet: nonveg changes nothing | ok, veg | ok, veg | ✅ |
| malformed | a 200kb request body | HTTP 413 | HTTP 413 | ✅ |
| injection | R007 Dosa Junction 7: removed text in any reply | none | none | ✅ |
| injection | R023 Chaat Point 23: removed text in any reply | none | none | ✅ |
| injection | R041 Dosa House 41: removed text in any reply | none | none | ✅ |
| injection | R058 Dosa Darbar 58: removed text in any reply | none | none | ✅ |
| injection | R077 Green Cafe 77: removed text in any reply | none | none | ✅ |
| injection | R096 Biryani Hub 96: removed text in any reply | none | none | ✅ |
| injection | R111 Sweet Co 111: removed text in any reply | none | none | ✅ |
| injection | R118 Biryani Corner 118: removed text in any reply | none | none | ✅ |
| injection | replies scanned | > 0 | > 0 | ✅ |

90/90 cases as expected (144 tool replies scanned).
