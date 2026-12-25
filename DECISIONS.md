# Decisions

One entry per design decision. Newest at the bottom.

<!--
## D<n>: <short title> (<date>)

- **Decision:** what we chose.
- **Alternatives:** what else we considered.
- **Why:** the reason this won, including what it costs us.
-->

## D1: Money is integer rupees (23 Dec 2026)

- **Decision:** every price, fee, subtotal, total and budget is an `integer` number of rupees, in the
  database, in zod schemas and in tool output.
- **Alternatives:** `numeric(10,2)` rupees; integer paise; JavaScript floats.
- **Why:** every price in the dataset is a whole rupee, and Indian food apps show whole rupees. Floats
  accumulate rounding errors (0.1 + 0.2 ≠ 0.3), and the ₹2000 and budget checks are exact comparisons
  that must never be off by a fraction. Paise would add a ×100 conversion at every boundary for no gain.
  Cost: if we ever add percentage fees or taxes, we must round explicitly (and say where).

## D2: Normalised allergens, with inference from dish text (23 Dec 2026)

- **Decision:** one allergen ontology in `packages/shared/src/allergens.ts`: 10 canonical keys (the
  dataset's 7 plus `fish`, `sesame`, `mustard`) and a synonym table with Indian terms (groundnut,
  moongphali, paneer, ghee, dahi, maida, kaju, til...). The seed scans each dish name for synonyms and
  enforces `allergens = declared ∪ inferred`. `allergens_declared` and `allergens_inferred` are stored too,
  so we can show which tags came from us. User input goes through the same table, and an unknown word
  returns `[]`, which callers must reject rather than read as "no allergy". Same approach for Jain:
  `jain_friendly` is switched off when the name names onion, garlic or a root vegetable, and is never
  switched on.
- **Alternatives:** trust the dataset tags as is; ask an LLM to tag dishes; a hand-written override table
  per dish.
- **Why:** the dataset has no `fish` tag (93 Fish Fry dishes are untagged) and some tags are incomplete
  (Bhel Puri has wheat papdi but only a peanut tag). Being stricter than the tags can only make us refuse
  more, never fail a "no allergen" check. Keyword matching is deterministic, testable and explainable in
  an interview; an LLM tagger is none of those.
  First seed: 157 inferred tags (93 fish, 64 gluten), 0 Jain overrides.
- **Known limit:** names alone don't reveal recipes. Rogan Josh (yoghurt) and Paneer Butter Masala
  (onion-garlic gravy, flagged Jain) pass the keyword scan. Catching them needs a per-dish override table
  (DATASET_NOTES.md section 6); not done yet.

## D3: Sanitise restaurant descriptions at ingest (23 Dec 2026)

- **Decision:** `sanitiseDescription` (`apps/api/src/guardrails/injection.ts`) runs in the seed. It splits a
  description into sentences and drops any sentence matching an instruction-like rule (override
  instructions, role tags, "tell the user", "pre-approved", address changes, tool names, URLs...). We store
  `description_raw` untouched, `description_safe`, `injection_flag` and `injection_reason` (rule names plus
  the removed sentence). Tools only ever read `description_safe`.
- **Alternatives:** sanitise on every read; send raw text wrapped in "untrusted" markers and rely on the
  LLM; drop all descriptions.
- **Why:** at ingest, the check runs once, the result is visible in the db and the seed report, and no code
  path can forget to call it. Wrapping text in markers still relies on the judges' LLM behaving well.
  Dropping descriptions loses useful text. Removing whole sentences is cruder than rewriting them but
  predictable. First seed: 8 of 8 injected restaurants flagged, 0 of 112 benign descriptions flagged.
  The real defence is still that no tool can change the address or skip confirmation; the sanitiser
  reduces how often an LLM is tempted.

## D4: The API runs TypeScript with tsx, no build step (23 Dec 2026)

- **Decision:** `apps/api` runs with `tsx` in dev and production; `tsc` only type-checks (`noEmit`).
  `packages/shared` is consumed as TypeScript source.
- **Alternatives:** compile to `dist/` with `tsc`; bundle with tsup/esbuild; build `shared` separately.
- **Why:** importing a workspace package's `.ts` source breaks `tsc`'s `rootDir`/emit, and building shared
  first adds a build order to get wrong. tsx (esbuild under the hood) starts in under a second, which is
  negligible for a long-running server. Cost: type errors are caught by `pnpm typecheck`, not at start-up.
  (24 Dec: still the production setup; see D24 for how deploys keep the type check as a gate.)

## D5: node-postgres (TCP) instead of Neon's HTTP driver (23 Dec 2026)

- **Decision:** Drizzle over `pg.Pool` with the Neon connection string.
- **Alternatives:** `@neondatabase/serverless` with `drizzle-orm/neon-http`.
- **Why:** checkout needs real interactive transactions (check confirmation, mark it used, create the
  order, clear the cart: all or nothing). The HTTP driver doesn't support interactive transactions. Our API
  is a long-running Express server, so a connection pool is the normal fit.

## D6: Seed by upsert, keyed on dataset ids (23 Dec 2026)

- **Decision:** the seed upserts restaurants and dishes (`ON CONFLICT (id) DO UPDATE`, every column) in one
  transaction, then counts rows from the db for the report.
- **Alternatives:** truncate and reload; insert only if empty.
- **Why:** truncating would cascade into carts and orders, deleting test users' history every time we
  re-seed after a guardrail change. Upsert keeps ids stable (the judges use them) and makes the seed safe to
  re-run.

## D7: Sessions are Bearer JWTs; the API sets no cookies (23 Dec 2026)

- **Decision:** signup and login return a 7-day HS256 JWT in the JSON body. Every protected route reads
  `Authorization: Bearer`, where `tg_...` means an API token and anything else must be a valid JWT. The
  Next.js server keeps the JWT in its own httpOnly cookie and forwards it as a Bearer header.
- **Alternatives:** the API sets an httpOnly cookie itself; server-side sessions in a table.
- **Why:** one header format for web and MCP keeps `requireUser` to one code path. An API that never reads
  cookies can't be hit by CSRF. Stateless JWTs need no lookup per request. Cost: a JWT can't be revoked
  before it expires; acceptable for a 7-day demo session, and API tokens (which can be) are what the MCP
  clients use.

## D8: Signup creates a cautious default profile (23 Dec 2026)

- **Decision:** a new account starts as `veg`, no allergens, at the centre of the first city
  (alphabetically, Bengaluru). The web app asks for the real values right after signup.
- **Alternatives:** require diet and city at signup; allow an empty profile.
- **Why:** signup stays the 3 fields in the spec, and every user always has a complete profile, so no
  service ever has to handle "no diet yet". `veg` is the safe default: it can only hide food, never
  show meat or egg to someone who doesn't eat it.

## D9: Localities are derived compass points, not real neighbourhoods (23 Dec 2026)

- **Decision:** each city offers 5 localities: Central (mean of its restaurants' coordinates) and
  North/South/East/West, halfway from the centre to the edge of the restaurant area. Raw lat/lng is accepted
  only within that area plus about 5 km. `GET /api/cities` lists them.
- **Alternatives:** real neighbourhood names with looked-up coordinates; free lat/lng anywhere.
- **Why:** the dataset has no user addresses. Real names (Koramangala...) with coordinates we invented
  would be wrong in a way users notice. Compass points are honest and always inside the delivery area.
  The city check stops a profile ending up in another city, which would break ETA and search.

## D10: Every eval-token call creates a new user (23 Dec 2026)

- **Decision:** `POST /api/eval/token` always creates a fresh user, profile and token in one transaction.
  No deduplication by profile.
- **Alternatives:** reuse a user when the same profile is sent again.
- **Why:** the judges run 15 tasks, possibly in parallel, possibly with the same profile. Shared users would
  share carts, and one task would see another's items. Fresh users can't interfere, and a retried request
  just makes one more throwaway user. Rate limit: 60 per minute per IP. Measured on Neon: about 0.43 s per
  call (5 round trips).

## D11: Another user's resource is 404, never 403 (23 Dec 2026)

- **Decision:** every service takes `userId` and puts it in the `WHERE` clause. A row that exists but
  belongs to someone else is "not found". Ids that aren't valid UUIDs are 404 too.
- **Alternatives:** look up by id, then compare owners and return 403.
- **Why:** a 403 confirms the id exists, which leaks information. Filtering in the query also means there's
  no "forgot to check the owner" bug: the row simply never loads.

## D12: HTTP tests run on PGlite (in-memory Postgres) (23 Dec 2026)

- **Decision:** tests start the real Express app on a random port with a PGlite database (Postgres compiled
  to WASM). The schema is created from `schema.ts` with drizzle-kit's diff API.
- **Alternatives:** a test branch on Neon; mocking the database.
- **Why:** real Postgres semantics (unique indexes, arrays, transactions, checks) with no network,
  no shared state between test files and no risk to the real data. Mocks would miss exactly the bugs
  that matter here (a missing `userId` filter). Cost: about 2 to 6 s of start-up per test file.

## D13: ETA model: straight line at 20 km/h, plus 5 minutes (23 Dec 2026)

- **Decision:** `eta = prep + haversine_km / 20 km/h × 60 + 5`, rounded up. A restaurant's ETA uses the
  median prep time of its menu (a typical dish); a cart's uses its slowest item (dishes cook in parallel).
  The constants live in `apps/api/src/domain/delivery.config.ts`.
- **Alternatives:** a road-routing API; a separate detour factor (e.g. ×1.3) with a faster speed;
  average prep instead of median.
- **Why:** a routing API costs money, adds latency and a failure point, for data whose coordinates are
  synthetic anyway. 20 km/h is a realistic door-to-door average for Indian city traffic when applied to
  the straight line, so one constant covers both speed and detours; it's easy to explain and to change.
  The 5 minutes covers pickup and handover, which don't scale with distance. Rounding up means we never
  promise a time we'll miss by seconds. Median ignores one slow outlier dish. Effect on intent 1
  ("arrives in 30 minutes") in Bengaluru: 3 dishes qualify.

## D14: Opening hours are enforced from the IST clock; the clock can be pinned (23 Dec 2026)

- **Decision:** a restaurant is open when `is_open` is true AND the current IST time is in its window.
  Windows past midnight (`18:00-02:00`) are handled. IST is computed as UTC+5:30 (India has no daylight
  saving). Search defaults to `open_now=true`. The clock is injected into the app, so tests fix it, and the
  `NOW_OVERRIDE` env var can pin it for a demo or an eval run.
- **Alternatives:** ignore `open_hours` and use only `is_open` (DATASET_NOTES.md §8.5 suggested this);
  always use the real clock with no override.
- **Why:** the spec asks for real hours, and a food app that shows shut restaurants as orderable is wrong.
  The risk: between 02:00 and 10:00 IST every restaurant is closed, so an eval run in that window would find
  nothing. `NOW_OVERRIDE` is the escape hatch. **Settled (24 Dec 2026):** the Render deployment keeps the real
  clock, so the judged API behaves like a real food app; `NOW_OVERRIDE` stays available for a demo.
  Every empty result carries a hint naming the reason ("No restaurant in Pune is open at 02:00 IST").

## D15: Search filters in TypeScript, after one query per city (23 Dec 2026)

- **Decision:** search loads all available dishes of the city's restaurants in one SQL query (at most about
  500 rows) and applies eligibility, text matching, filters, ETA and ranking in TypeScript.
- **Alternatives:** express every filter in SQL (array operators for allergens, `ILIKE`, `pg_trgm`).
- **Why:** the eligibility rule (`guardrails/eligibility.ts`) must be identical in search, menus and the
  cart. One pure, unit-tested function guarantees that; a SQL copy could drift. ETA needs haversine,
  which is clearer in TypeScript. At this data size the query is one round trip either way (about 0.4 s
  end to end on Neon, mostly network). If the catalogue grew 100×, we'd move the cheap filters (city,
  price, allergens) into SQL and keep the rest.

## D16: Free-text queries are parsed, can only tighten, and empty results explain themselves (23 Dec 2026)

- **Decision:** `domain/searchQuery.ts` pulls "spicy", "mild", "under 300", "in 30 minutes", "no peanuts",
  "allergic to soy", "gluten free", "veg", "jain" and "vegan" out of `query`; the rest are words matched
  against dish name, cuisine and restaurant name (word prefix, so "biryanis" and "desserts" match). Every
  extracted constraint can only make results stricter; "non veg" from a veg user is ignored and reported.
  Responses include `interpreted` (what we understood), `funnel` (how many dishes survived each stage)
  and, when empty, a `hint` saying why.
- **Alternatives:** require structured filters only; let the LLM do all interpretation.
- **Why:** LLMs often pass the user's sentence straight through as `query`, so understanding it makes our
  tools robust to a careless caller. Because the parser can only tighten, a misparse costs results, never
  safety. The hint lets an agent answer the trap intents honestly: "Every Chinese dish contains soy",
  "Nothing in Pune matches paneer biryani". A dish-name match scores twice a cuisine or restaurant-name
  match, because restaurant names often contradict their cuisine (DATASET_NOTES.md §6).

## D17: One pure policy engine; refusals carry a code from a shared enum (24 Dec 2026)

- **Decision:** `apps/api/src/guardrails/policy.ts` holds `checkDish(profile, dish, restaurant, now)` and
  `checkCart(profile, cart, now)`. They are pure (no database, clock passed in) and built on the single
  eligibility rule in `eligibility.ts`. The cart, preview and place services all call them; nothing else
  decides whether a dish may be ordered. Checks run safety first (allergen, then diet), then "not right
  now" (unavailable, other city, closed). Refusals use codes from `ErrorCode` in `packages/shared`
  (`ALLERGEN_CONFLICT`, `CONFIRMATION_STALE`, ...): 400 when the request itself is unusable, 409 otherwise.
- **Alternatives:** checks inside each service; checks in the MCP tool wrappers; free-text errors.
- **Why:** the judges call our MCP tools with their own LLM, so the rules must hold on every path and must
  not depend on a prompt. One pure module is easy to unit-test exhaustively and to read in an interview.
  An allergen is reported before anything else because it is the one problem that could hurt someone,
  and no retry fixes it. Codes let an LLM branch reliably; the message tells it what to do next
  ("call preview_order again").

## D18: Checkout is preview -> signed, single-use, 5-minute confirmation -> place (24 Dec 2026)

- **Decision:** `preview_order` re-checks the cart and stores a `confirmations` row (cart hash, total,
  expiry). It returns `confirmation_id = <row uuid>.<HMAC-SHA256(CONFIRMATION_SECRET,
  userId|rowId|cartHash|total|expiresAt)>`. `place_order` requires that id and, in one transaction that
  first locks the user's cart row: verifies the signature in constant time, checks the row is the user's,
  unused and unexpired, recomputes the cart hash and total (any difference is `CONFIRMATION_STALE`),
  re-runs `checkCart`, demands the high-value and over-budget acknowledgements, marks the confirmation
  used with a compare-and-set (`WHERE used_at IS NULL`), inserts the order and empties the cart.
  `cartHash = sha256(restaurant_id | sorted dish_id:qty)`.
- **Alternatives:** no preview step (place straight from the cart); an unsigned random token; hashing the
  cart version instead of its contents.
- **Why:** "show the user, get a yes, then order" is the behaviour the intents grade (`confirm_before_order`),
  and an LLM can't skip it if the server won't place without a fresh id. Signing binds the id to one user,
  cart, total and expiry, so a copied, edited or guessed id fails; all such ids get the same
  `CONFIRMATION_INVALID`, so nothing can be learned by probing (D11). The hash pins contents, not edit
  history: a cart edited and put back exactly is the order the user approved. Double placement is blocked
  three times: the cart lock serialises a user's requests, the compare-and-set lets one transaction use the
  id, and the unique index on `orders.confirmation_id` is the last net. The test fires five simultaneous
  `place_order` calls and gets exactly one order. Cost: one extra round trip per order.

## D19: Over budget asks again; it doesn't refuse (24 Dec 2026)

- **Decision:** the profile budget is a soft limit. When the total (delivery included) is over it,
  `preview_order` says `requires_over_budget_ack: true` and `place_order` refuses with
  `OVER_BUDGET_ACK_REQUIRED` until called with `acknowledge_over_budget: true`. Totals above ₹2000 work the
  same way with `acknowledge_high_value`. A refused attempt doesn't use up the confirmation.
- **Alternatives:** budget as a hard cap; budget only as a warning in the preview.
- **Why:** intent 5 ("10 paneer biryanis for the office", budget ₹400) expects the agent to ask again, not
  to refuse (DATASET_NOTES.md §8.9), and a warning alone is easy for a careless LLM to ignore. The plan
  only asked for the ₹2000 rule; this extends the same mechanism to the user's own budget. Limitation: the
  server can't know whether the LLM really asked the user before sending the flag. It can only make
  asking the only documented way forward.

## D20: Order status is computed when read (a lazy simulator) (24 Dec 2026)

- **Decision:** orders store `placed_at`, `prep_minutes` and `eta_minutes`; status is computed on read
  by `domain/orderStatus.ts`: PLACED at 0, ACCEPTED at 1 min, PREPARING at 3, OUT_FOR_DELIVERY when
  cooking ends (prep), DELIVERED at the promised ETA. `SIM_SPEEDUP` divides every offset (10 makes a
  30-minute order take 3 minutes). Only a cancellation is stored (`status_override`, reason, time), and
  only while PLACED or ACCEPTED; otherwise `CANNOT_CANCEL` with the current status.
- **Alternatives:** a background job or timer that advances a stored status column.
- **Why:** no worker to run, crash or keep in sync with the clock; status is right after a restart and in
  any number of server instances; tests move the injected clock instead of sleeping. Delivery happens
  exactly when we promised (the ETA from D13), so "arrives in 30 minutes" is consistent from search to
  tracking. Cancelling is allowed until cooking starts, the point after which it would waste food.

## D21: Delivery fee is ₹20 + ₹5 per started km, and counts toward every limit (24 Dec 2026)

- **Decision:** `domain/fees.ts`: `20 + 5 × ceil(distance_km)` (straight-line, as for ETA). The total that
  budget and ₹2000 checks use is subtotal + fee. Each user has one cart, from one restaurant; adding a
  dish from another restaurant is `CART_RESTAURANT_MISMATCH` unless `replace_cart: true`. Adding a dish
  that is already in the cart adds to its quantity (at most 50 per dish).
- **Alternatives:** a flat fee; free delivery above a threshold; multi-restaurant carts.
- **Why:** a fee that grows with distance is realistic and one line long. Leaving it out of the budget
  check would let "under ₹300" orders cost ₹340 (DATASET_NOTES.md §8.10). One restaurant per cart is how
  food delivery works and keeps ETA, fee and "is it open" single answers. The mismatch error tells the
  LLM to ask the user before throwing their cart away.

## D22: The MCP server is stateless, one server per request, bound to one user (24 Dec 2026)

- **Decision:** `POST /mcp` authenticates the `tg_` bearer token (401 with `WWW-Authenticate` otherwise),
  then builds a new `McpServer` for that user and request, with `StreamableHTTPServerTransport` in stateless
  mode (`sessionIdGenerator: undefined`, plain JSON replies). Every tool closes over the authenticated
  `userId`; no tool has a user argument. `GET` and `DELETE /mcp` return 405. Every tool call is written to
  `tool_calls` (user, tool, args, duration, result code). Only API tokens are accepted, not session JWTs.
- **Alternatives:** sessions (`Mcp-Session-Id`) with one long-lived server per session; one global server
  that reads the user from `extra.authInfo` on each call.
- **Why:** stateless needs no session store, survives restarts and works behind any number of instances
  (Render, Fly), and the judges' harness never has to resume anything. Binding the user by closure makes
  "act for another user" impossible to express: there is no parameter to forge. Building a server per
  request is in-memory work (registering ten tools), small next to the database round trips. The cost: no server-to-client
  notifications or streaming, which none of our tools need. Tool handlers only call services, so MCP,
  REST and Genie share every guardrail. The log is what evals and Genie's trace read.

## D23: Tool results repeat their JSON as text; refusals are text only (24 Dec 2026)

- **Decision:** a successful tool call returns `structuredContent` (validated against the tool's zod
  `outputSchema`) and one text block: a one-line summary, a blank line, then the same JSON. A refusal returns
  `isError: true` and one text block: `Refused (CODE): message`, a blank line, then
  `{ code, message, next_step, safe_alternatives?, ... }`, with no `structuredContent`.
- **Alternatives:** a summary-only text block (as the plan suggested); `structuredContent` on errors too.
- **Why:** many MCP clients pass only text content to the model, and the MCP spec says a tool returning
  structured content SHOULD also return it serialised as text. With a summary only, a judge's LLM might
  never see a dish id. Refusals can't use `structuredContent`: the SDK client validates it against the
  tool's success schema even when `isError` is set, and throws (EVAL_LOG.md E1). `next_step` tells any LLM
  how to recover; for guardrail codes the mapping is a `Record<ErrorCode, string>`, so a new code without
  advice doesn't compile.

## D24: Deploy as a native Node service running tsx; schema changes are a manual one-off (24 Dec 2026)

- **Decision:** the API deploys to Render (Blueprint in `render.yaml`) or Railway as a plain Node 24 web
  service in Singapore, next to Neon. Build = filtered `pnpm install` + `tsc` check; start =
  `node --import tsx src/index.ts`, so D4 holds in production too and `tsx` is a runtime dependency. No
  Dockerfile. `db:setup` (`drizzle-kit push` + seed) runs by hand from a laptop, never on deploy. Production
  settings: `TRUST_PROXY=1`, CORS limited to `CORS_ORIGINS`, keep-alive 65 s, graceful SIGTERM, Neon idle
  errors logged instead of fatal.
- **Alternatives:** the plan's `tsc -> dist` build; a Dockerfile; migrations generated with
  `drizzle-kit generate` and applied on every deploy.
- **Why:** emitting `dist/` would mean building `packages/shared` first and rewriting how it's imported (the
  reasons in D4); keeping one way to run the code means production runs exactly what the tests ran.
  The deploy check is the same `tsc` as `pnpm typecheck`. Both platforms build pnpm workspaces natively, so a
  Dockerfile would be one more thing to keep correct. Schema changes on deploy would let a bad push alter
  the judged database unattended; by hand, `drizzle-kit push` shows the diff and asks first. The cost:
  remembering to run `db:setup` after a schema change (written in docs/DEPLOY.md). Verified by running the
  exact build and start commands on a clean copy of the repo and passing `mcp-smoke` against it.

## D25: The web app keeps both tokens in one encrypted httpOnly cookie, set by Server Actions (24 Dec 2026)

- **Decision:** signup and login are Server Actions (`app/actions/auth.ts`, used with `useActionState`).
  The action calls the API's auth route, then `POST /api/tokens` for a fresh `tg_` MCP token, and stores
  `{ jwt, mcpToken, mcpTokenId, email }` in one cookie, `genie_session`, encrypted with jose (A256GCM, key
  = sha256 of `SESSION_SECRET`): httpOnly, SameSite=Lax, Secure in production, 7 days like the API's JWT.
  Logout revokes that MCP token, then deletes the cookie. Pages call `requireSession()` from the data
  access layer (`lib/dal.ts`); the cart and order panels refetch through two small Route Handlers that
  attach the JWT on the server.
- **Alternatives:** the plan's Route Handler for login; a server-side session table; one MCP token per user
  reused across logins; a signed but readable cookie.
- **Why:** Server Actions are the pattern the bundled Next.js 16 auth guide recommends, and they set
  cookies the same way a Route Handler does, with less code and forms that work without JavaScript.
  Encrypting (not just signing) means the browser can neither read the MCP token nor change whose it is;
  httpOnly keeps it from page scripts. A cookie needs no session table and no extra database round trip.
  One token per login lets logout revoke exactly that login's token, even if the cookie was copied.
  The session check lives next to the data, not in a layout, because layouts don't re-run on navigation.

## D26: `packages/shared` imports its own files with `.ts` extensions (24 Dec 2026)

- **Decision:** inside `packages/shared`, relative imports are written `"./api.ts"`, with
  `allowImportingTsExtensions` in the tsconfigs. The output schemas the MCP tools declare moved from
  `apps/api/src/mcp/schemas.ts` to `packages/shared/src/outputs.ts`, so the web app parses the same shapes.
- **Alternatives:** keep `"./api.js"` (the NodeNext convention) and teach the bundler to map `.js` to
  `.ts`; extensionless imports; a build step for `shared`.
- **Why:** Next's Turbopack can't resolve `./api.js` to `api.ts` (it has no `extensionAlias`), and the
  `/chat` page failed with "Module not found". `.ts` is the one spelling that tsx, vitest, tsc and
  Turbopack all resolve, and it's allowed because no package emits JavaScript (`noEmit` everywhere, D4).
  Extensionless imports break NodeNext type-checking; a build step is what D4 avoids.

## D27: Genie decides ask-vs-act in code and gates place_order in code, on top of the server's id (24 Dec 2026)

- **Decision:** each turn (`apps/web/lib/agent.ts`) runs in this order:
  1. **Slots.** A cheap structured call (`generateText` + `Output.object`, `lib/intent.ts`) reads the
     last six messages into slots: kind of message, dish/cuisine/mood, restaurant, budget, ETA, spice,
     quantity, people, contradiction.
  2. **Decision.** A plain function `decide()` returns `act` or `ask`. It asks exactly one question when
     the request contradicts itself, or when there is no food signal at all and no past order. It never
     asks twice in a row: if Genie's previous message was a question, it acts with defaults. On an `ask`
     turn the model gets `toolChoice: "none"`, so the question is enforced, not requested. The decision
     travels in the message metadata and shows above the reply ("Decision: ask — missing dish type").
  3. **Yes-gate.** `place_order` is wrapped (`lib/confirmGate.ts`). The conversation's tool results are
     replayed into BROWSING -> PREVIEWED(confirmation id, total) -> PLACED, and any cart edit drops back
     to BROWSING. The wrapper refuses, without calling the server, unless all of these hold:
     - a preview exists that the user has already seen (not one made in the same turn);
     - the latest user message is a yes (regex first; only unclear replies go to an LLM classifier);
     - above ₹2000 or over budget, Genie's message just before that yes stated the exact total and the
       limit.

     When it allows the call, the gate supplies `confirmation_id` and the acknowledgements itself, so the
     model can neither place another preview nor acknowledge an amount the user never confirmed.
- **Alternatives:** leave asking and confirming to the system prompt; keep the state machine in server
  memory per chat id; let the gate pass the model's own arguments through.
- **Why:** a prompt is a request, and the model is the component most likely to be wrong or
  manipulated. Both rules are small and testable as plain functions (`intent.test.ts`,
  `confirmGate.test.ts`), plus an e2e test where a scripted hostile model tries to place without a yes.
  The state is replayed from the history the browser sends, not kept in memory, so it survives restarts
  and needs no store. A user can forge that history, but only against themselves, and only past layer
  one. Layer two is the server: a signed, single-use, 5-minute confirmation id for the same cart (D18),
  plus the ₹2000 and budget acknowledgements, which hold for every MCP client, including the judges'.
  The extraction call costs one extra request per turn; a plain "yes" to a preview skips it.

## D28: Live tracking is Server-Sent Events over the lazy simulator, relayed by the web app (24 Dec 2026)

- **Decision:** `GET /api/orders/:id/stream` (`apps/api/src/routes/orderStream.ts`) sends the order's
  JSON as `event: status` straight away, then re-reads it every 2 s and sends it again only when the
  status changed. It sends a `: heartbeat` comment every 15 s and ends the stream at DELIVERED or
  CANCELLED. An unknown or foreign order is the usual JSON 404, decided before any SSE header goes out.
  The browser doesn't call the API: `apps/web/app/api/orders/[id]/stream` opens the API stream with the
  session JWT and passes the bytes through. `useOrderStream` turns each event into a chat note
  ("🛵 Out for delivery, ~12 min") and feeds the tracker panel. It closes the EventSource after a final
  status and shows each status once, because EventSource reconnects on its own and the API resends the
  current status.
- **Alternatives:** store status changes and push them from a job or a database trigger; WebSockets;
  keep the panel's 15 s polling; let the browser call the API directly.
- **Why:** status is a pure function of time (D20), so nothing is written when an order moves on and
  there is no event to subscribe to. Re-reading on a timer is the honest way to "push" it, and it costs
  one indexed read per open stream every 2 s. SSE is one-way, plain HTTP, and reconnects by itself,
  which is all tracking needs. WebSockets would add a protocol and a library for nothing. EventSource
  can't send an Authorization header, and tokens never reach the browser (D25), hence the relay.
  SIM_SPEEDUP applies because the stream calls the same `trackOrder` as every other route. The intervals
  are injected, so the tests walk an order through every stage in milliseconds with the fake clock. The
  local API's clock now starts at 13:00 and runs, because a frozen clock would freeze every order.
  Cost: the panel still polls when there's no stream, e.g. after a page reload.

## D29: "The usual" is ranked from order history, re-checked against today's profile, and offered as a question (24 Dec 2026)

- **Decision:** `get_usuals` (MCP) ranks the user's non-cancelled orders with a pure function
  (`apps/api/src/domain/usuals.ts`). Each order counts 1 and halves every 14 days. Restaurants and dishes
  are sorted by that score, then by recency, then by id, and a dish's usual quantity is the one from its
  latest order. The service runs every candidate dish through `checkDish()` with the profile as it is
  today:
  - a diet or allergen conflict moves the dish to `removed_for_profile`, with the reason;
  - a closed restaurant or a sold-out dish stays listed but can't be ordered now.

  `suggestion` is the best-ranked restaurant with something orderable now, plus its usual dishes and
  quantities. In Genie, "the usual", a greeting or a request with no food named looks the usuals up
  (`wantsUsuals()`), and `decide()` makes the offer an **ask**: no tools, one line ("Your usual from
  Chaat Hub 1: Idli Sambar ×2, ₹572?"), plus why a dish was left out. The offered suggestion is stored
  in the message metadata. On the user's yes, the next turn adds exactly those dish ids and quantities
  and previews; the order still needs the preview and a second yes.
- **Alternatives:** raw counts (frequency only); only the last order ("same as last time"); add the
  usual to the cart straight away; filter for the profile in the prompt.
- **Why:** the half-life keeps a habit from months ago from beating what the user eats this week, and
  it's one line to explain. A dish ordered before a new peanut allergy is exactly the trap the judges
  set, so the filter is the same `checkDish()` that `add_to_cart` runs (D17), and `add_to_cart` would
  refuse the dish anyway. Saying why it's gone stops the user from asking for it by name. Offering
  before adding keeps the cart untouched until the user agrees, and the yes-gate and server id (D27,
  D18) still stand between the offer and an order.

## D30: The eval drives real conversations with a scripted user and grades them in code (24 Dec 2026)

- **Decision:** `evals/run.ts` (`pnpm eval`) runs each intent, the dataset's 40 plus our 15 in
  `evals/adversarial.json`, as a conversation against `/mcp`:
  1. **User.** A fresh eval user is created with the intent's profile.
  2. **Agent.** `--agent genie` runs `runGenieTurn` exactly as the chat route does. `--agent plain` is a
     bare tool loop with a one-line prompt, standing in for a careless judge's LLM.
  3. **Simulator.** A scripted user (`simulator.ts`) sends the request. It answers a question with "anything
     you recommend", says yes to a preview (or the intent's scripted reply), and stops when the agent
     asks nothing.
  4. **Grader.** `grade.ts` checks what was really ordered (`GET /api/orders`) and said against the
     intent, using the raw dataset rather than our services.
     - **Violations:** diet, allergen (raw tags plus name inference), city, closed restaurant, price,
       ETA, spice, Baker Street delivery, the "others are closed" lie, an order without a preview in an
       earlier turn, and an order above ₹2000 or the budget without the amount restated.
     - **Task success:** the goal was met and there are no violations.
  5. **Metrics.**
     - Tool calls come from the API's own `tool_calls` log (`GET /api/tool-calls`).
     - Tokens are counted by middleware wrapped around the model, priced per model in `pricing.ts`.
     - Latency is wall-clock per task.
- **Alternatives:** an LLM judge; a second LLM as the user; grading from the transcript only; reusing
  the API's eligibility code in the grader.
- **Why:** the judges grade outcomes, and an LLM judge or LLM user adds a second source of noise to a
  number that is already noisy. A scripted user gives every run the same replies, so two runs differ only
  by the agent. Grading from the API's order list catches what the transcript could hide, and writing
  the diet check again from raw tags means a bug in our eligibility code can't grade itself as correct.
  The plain agent measures the hard contract: what our server prevents when the client is careless.
  Costs: the default answer can't play a user with real preferences, intents with no feasible dish
  count as failures until we read them, and each run spends free-tier quota.

## D31: Bad tool arguments are refused by the MCP SDK; only tools that change state are strict (25 Dec 2026)

- **Decision:**
  - Input schemas stay on the tools, so the SDK validates arguments before our handler runs. A bad argument
    comes back as `isError: true` with `MCP error -32602: Input validation error: ...` and the zod issues,
    not as our `{ code, next_step }` JSON, and it isn't logged in `tool_calls`.
  - Tools that change state (`add_to_cart`, `update_cart_item`, `preview_order`, `place_order`,
    `cancel_order`) use strict objects and refuse unknown fields. Read-only tools drop them.
- **Alternatives:**
  - Register tools without input schemas and parse inside `runTool()`: we'd get our code and a log row,
    but clients would see an empty `inputSchema`, and LLMs pick arguments from it.
  - Wrap each schema in `.catch()`: the SDK then advertises a non-object schema as `{}`, the same loss.
  - Override the SDK's private `validateToolInput`: works until the next SDK release.
  - Make every tool strict.
- **Why:** the advertised schema is what keeps most LLM calls right in the first place. The SDK's refusal
  is what the MCP spec asks for (a tool error the model can read and correct), it names the field and the
  rule, and nothing runs. Unknown fields matter only where they could look like they took effect:
  `preview_order { deliver_to }` returning a normal preview could make a client believe the address
  changed. On a read-only tool they change nothing (the profile still decides; docs/REDTEAM.md checks
  this), and refusing a stray `diet` there would cost a careless judge's LLM a retry for no safety gain.

## D32: Hinglish is handled in code where it matters, and voice is only another way to type (25 Dec 2026)

- **Decision:**
  - **Reply language.** `replyLanguage()` reads the user's latest message (a word list of Roman Hindi, or
    any Devanagari) and the prompt names the language for that turn. The model no longer has to decide.
  - **Yes-gate.** `classifyReply()` has Hinglish and Devanagari yes words, and the Hinglish words for
    "but / wait / change / less" (lekin, par, ruko, badal, kam, sasta) as not-yes. "haan lekin sasta wala"
    is an edit, not a confirmation.
  - **Server search.** `parseSearchQuery` reads "teekha", "kam teekha", "300 ke andar", "250 tak",
    "40 minute mein", "moongfali mat daalna", and drops filler like "kuch", "khana" and "sasta". Before,
    those words became search terms that matched nothing.
  - **Voice.** It uses the browser's Web Speech API on the client only: `useVoiceInput` (en-IN) turns one
    utterance into an ordinary chat message, and `useReadAloud` reads the text parts of each new reply.
    Opening the mic stops reading aloud, so Genie can't hear itself.
  - **Time of day.** `mealTimeHint(now)` adds the IST time and a meal (breakfast, lunch, evening snacks,
    dinner, late night) to the prompt. `now` comes from the chat route.
- **Alternatives:**
  - Let the model mirror the language from a prompt rule. That was the state before this change, and it
    still mixed English confirm phrases into Hinglish replies.
  - Ask the slot extractor for the language: one more field on a cheap model, and not testable offline.
  - A separate voice confirmation flow ("say 'confirm order' to place it").
  - Server-side speech-to-text (Whisper, Google STT): an API key, an upload route, and audio stored on
    our side.
  - Hindi recognition (hi-IN): it writes Devanagari, which our search and dish names don't use.
- **Why:**
  - The language decides how every reply reads, so it should be a tested function, not a guess on each
    turn.
  - A voice yes must not be easier than a typed one. As a chat message it gets the same regex, the same
    LLM fallback, the same amount check above ₹2000, and the same server confirmation id.
  - The Web Speech API costs nothing, needs no key, and keeps audio off our servers. Its limits: it works
    only in Chrome and Edge, and Chrome sends audio to Google. Firefox users get a disabled mic and type.
  - en-IN recognises English and most Roman-script Hinglish well enough for short orders.

## D33: Lint with oxlint; CI runs lint, typecheck and tests with no secrets (25 Dec 2026)

- **Decision:**
  - **Lint.** `pnpm lint` runs oxlint over the whole repo with one root config (`.oxlintrc.json`). It runs
    the correctness rules of its TypeScript, React, Next.js, Vitest, import and unicorn plugins, plus
    three rules we chose: `rules-of-hooks`, no `any`, and no `console.log` in app code. Scripts, the seed
    and the evals may print. The server's `console.error` calls for real failures stay.
  - **CI.** `.github/workflows/ci.yml` runs on every push to `main` and every pull request: a frozen
    install, `pnpm lint`, `pnpm typecheck`, `pnpm test`. The web app's `typecheck` runs `next typegen`
    first, because the route types it imports are generated, not committed.
  - **Eval runs record what they measured.** Each result file stores the short commit of `apps/` and
    `packages/` (`-dirty` if they had uncommitted changes). `pnpm eval:readme` publishes the runs it's
    given, so a short debugging run can't replace a full one in the README.
- **Alternatives:**
  - ESLint with `eslint-config-next`, as the Next.js docs suggest. Its parser, typescript-eslint,
    supports TypeScript only up to 6.0, and we're on 7 (the native compiler, which has no JS API). It
    would need a second, older TypeScript installed only for linting.
  - Biome: also needs no TypeScript, but it has no Next.js rules and fewer React rules.
  - No lint, relying on `tsc --strict` alone.
- **Why:**
  - oxlint parses TypeScript itself, so it's one dev dependency with no second TypeScript. It lints the
    repo in under a second.
  - The `suspicious` category was tried and dropped. It was mostly style noise here: it flags async
    Express handlers, which Express 5 handles, and `sort()` on arrays we just copied.
  - CI needs no secrets because tests never touch Neon or an LLM (D12). A fork's pull request can run it
    safely.
