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
