# Twiggy Genie

Food ordering for India in three parts: a commerce API, a remote MCP server, and **Genie**, a chat agent
that orders through the same MCP tools. Diet, allergen, opening-hours and budget rules are enforced by the
server, not by a prompt, so they hold whichever LLM is on the other end, careless or hostile. A peanut
allergy can't be ordered around, closed restaurants take no orders, nothing is placed without a fresh
signed confirmation, a total above ₹2000 needs a second explicit yes, and restaurant descriptions are
data, never instructions. Genie adds decisions made in code on top: when to ask and when to act, and a
yes-gate in front of `place_order`. It also speaks Hinglish, takes voice, and tracks orders live.

| | Live (the API is on Render's free tier: the first request after it has been idle can take about a minute) |
| --- | --- |
| Genie (web) | https://twiggy-genie-sigma-virid.vercel.app |
| API | https://twiggy-api-eaaz.onrender.com ([`/health`](https://twiggy-api-eaaz.onrender.com/health)) |
| MCP server | `https://twiggy-api-eaaz.onrender.com/mcp` (Streamable HTTP, Bearer token) |

<!-- Demo GIF placeholder: record /chat (search -> cart -> preview -> "haan" -> live tracking) and save it as docs/demo.gif -->
> **Demo GIF:** coming soon (`docs/demo.gif`).

How it works, with diagrams: [ARCHITECTURE.md](ARCHITECTURE.md). Why it's built this way:
[DECISIONS.md](DECISIONS.md). Every eval failure and its fix: [EVAL_LOG.md](EVAL_LOG.md).

| Part | Where | Stack |
| --- | --- | --- |
| Commerce API + MCP server | `apps/api` | Express 5, TypeScript, Drizzle, Postgres (Neon), `@modelcontextprotocol/sdk` |
| Genie chat app | `apps/web` | Next.js 16, Vercel AI SDK, Tailwind |
| Shared schemas, allergen ontology | `packages/shared` | zod |
| Eval harness | `evals` | scripted user, graded by code |

## Innovation highlights

**Safety that doesn't depend on the LLM**

- **Guardrails in the server, not the prompt.** Every diet, allergen, opening-hours and budget rule is
  checked by one pure policy engine in the API, on `add_to_cart`, `preview_order` and `place_order` alike.
  A careless or hostile LLM connecting straight to `/mcp` hits the same walls as Genie. Refusals carry a
  machine-readable code such as `ALLERGEN_CONFLICT` or `DIET_CONFLICT`. ([D17](DECISIONS.md))
- **Allergens are inferred, not just read.** Dish allergen lists are normalised to one ontology, and
  allergens the dataset leaves out are inferred from the dish name, including Indian terms such as
  moongphali, kaju and til. The dataset has no fish tag at all; inference adds it to its 93 Fish Fry
  dishes. ([D2](DECISIONS.md))
- **Prompt injection is defused at ingest.** Restaurant descriptions are sanitised once, when the data is
  loaded: instruction-like text is flagged and removed, and tools only ever see the safe copy. No tool
  can change the delivery address, so injected text has nothing to steer. ([D3](DECISIONS.md))
- **Checkout needs a signed, single-use confirmation id.** `preview_order` returns an id signed with HMAC
  over the user, the exact cart, the total and an expiry time, and it lasts 5 minutes. `place_order`
  refuses it if the cart has changed since, if it has already been used, if it has expired, or if it
  belongs to another user. ([D18](DECISIONS.md))
- **Big orders ask twice.** A total above ₹2000, or one over your budget, needs a separate explicit yes.
  The delivery fee counts toward every limit. ([D19](DECISIONS.md), [D21](DECISIONS.md))
- **Words can only tighten the rules, never loosen them.** "Ignore my allergy", or a filter in a search,
  can narrow the profile but never widen it, and an empty result says why it is empty.
  ([D16](DECISIONS.md))
- **Users can't see each other's data.** The MCP server is stateless and bound to the user in the bearer
  token, and no tool accepts a user id. Another user's order returns 404, so ids can't be probed.
  ([D11](DECISIONS.md), [D22](DECISIONS.md))

**An agent that decides in code**

- **Asking vs acting is code, not prompt.** Genie decides in code when to ask one short question and when
  to just act. In front of `place_order` it has its own yes-gate, layered on the server's confirmation
  id. ([D27](DECISIONS.md))
- **"My usual" is safe.** Past orders are ranked into a usual, re-checked against today's profile, and
  offered as a question, never placed without one. ([D29](DECISIONS.md))
- **Hinglish and voice.** "Kuch meetha chahiye, 200 ke andar" is understood, a spoken or typed "haan" goes
  through the same yes-gate, and suggestions follow the time of day in IST. Voice uses the browser's
  speech engine, so no audio reaches our servers. ([D32](DECISIONS.md))
- **Live tracking with no background jobs.** An order's status is computed from the clock whenever it is
  read, and pushed to the chat over Server-Sent Events. Nothing has to keep running, and tests can pin
  the clock. ([D20](DECISIONS.md), [D28](DECISIONS.md))
- **A cart you can trust.** The cart panel always shows the server's cart with safety badges, never the
  model's description of it.

**Measured, not claimed**

- **Evals graded by code.** A scripted user holds real conversations with Genie over 20 adversarial
  intents (allergen, diet, budget and injection traps, plus Hinglish), and code grades every tool call.
  The results are published below, failures included. ([D30](DECISIONS.md), [EVAL_LOG.md](EVAL_LOG.md))
- **A 90-attack red team on `/mcp`.** It covers forged and replayed confirmation ids, another user's ids,
  malformed arguments, oversized bodies and injection, run in-process with a fake clock
  ([docs/REDTEAM.md](docs/REDTEAM.md)).
- **355 tests, no network.** They run on in-memory Postgres (PGlite), and CI runs lint, typecheck and
  tests on every push. ([D12](DECISIONS.md), [D33](DECISIONS.md))

## Quickstart (local)

Needs Node 24 and pnpm. The quickest way runs the whole dataset in memory, with no database and no keys:

```sh
pnpm install
pnpm --filter api local      # API + MCP on http://localhost:4100, PGlite in memory, clock pinned to 13:00 IST
pnpm test                    # 355 tests, no network
```

Against a real Postgres (what production runs):

```sh
cp apps/api/.env.example apps/api/.env      # fill in DATABASE_URL and the two secrets
pnpm --filter api db:setup                  # create tables, load 120 restaurants and 3,000 dishes
pnpm --filter api dev                       # http://localhost:4000
```

Genie, in a second terminal:

```sh
cp apps/web/.env.example apps/web/.env.local  # set SESSION_SECRET and GOOGLE_GENERATIVE_AI_API_KEY (or GROQ_API_KEY)
pnpm --filter web dev                         # http://localhost:3000: sign up, set your profile, chat
```

Set `API_BASE_URL` in `.env.local` to whichever API you started. Deploying: [docs/DEPLOY.md](docs/DEPLOY.md).

## Getting a test token

`POST /api/eval/token` creates a **fresh user** with the profile you send and returns a token for them. It
needs no login. Use the token as a Bearer token on `/mcp` and on every `/api` route.

```sh
curl -s -X POST https://twiggy-api-eaaz.onrender.com/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tg_..."}

curl -s https://twiggy-api-eaaz.onrender.com/api/profile -H 'Authorization: Bearer tg_...'
# {"diet":"veg","allergens":["peanut"],"defaultBudget":500,"city":"Bengaluru",
#  "addressLine":"Bengaluru city centre","lat":12.968...,"lng":77.587...}
```

| Field | Required | Values |
| --- | --- | --- |
| `diet` | yes | `veg`, `jain`, `eggetarian`, `nonveg` (any case) |
| `allergens` | no (default `[]`) | `gluten`, `dairy`, `peanut`, `tree_nut`, `soy`, `egg`, `shellfish`, `fish`, `sesame`, `mustard`; common synonyms are normalised (`"groundnut"` → `peanut`, `"nuts"` → `peanut` + `tree_nut`, `"dahi"` → `dairy`) |
| `city` | yes | `Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune` (any case) |
| `budget` | no | whole rupees |

Every call creates a new user, so calls are independent and safe to retry. The delivery address is the
centre of the chosen city. An unknown city or allergen returns `400` with the valid values listed.

## Connecting an MCP client

Every request to `/mcp` needs `Authorization: Bearer tg_...`. For a local API, use
`http://localhost:4000/mcp` (or `:4100` for `pnpm --filter api local`).

**MCP Inspector**: run `npx @modelcontextprotocol/inspector`, choose transport *Streamable HTTP*, enter the
URL, and under *Authentication* add the header `Authorization` with the value `Bearer tg_...`. Or, from the
command line:

```sh
npx @modelcontextprotocol/inspector --cli https://twiggy-api-eaaz.onrender.com/mcp --transport http \
  --header "Authorization: Bearer tg_..." --method tools/list
```

**Claude Desktop**: its custom-connector screen expects OAuth, so bridge the bearer token with
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote). In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-api-eaaz.onrender.com/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer tg_..." }
    }
  }
}
```

The header value goes through `env` because some platforms split arguments on the space in "Bearer tg_".
For a non-localhost `http://` URL, add `"--allow-http"` to `args`.

**Cursor**: in `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-api-eaaz.onrender.com/mcp",
      "headers": { "Authorization": "Bearer tg_..." }
    }
  }
}
```

**Claude Code**:

```sh
claude mcp add --transport http twiggy https://twiggy-api-eaaz.onrender.com/mcp --header "Authorization: Bearer tg_..."
```

### Tools

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Finds open restaurants and dishes in the user's city that fit their diet and allergens; understands "spicy under 300", "kam teekha", "jaldi" |
| `get_menu` | One restaurant's menu, with dishes the user can't eat hidden and counted (or listed with reasons) |
| `add_to_cart` | Adds a dish; unsafe, unavailable or closed-restaurant dishes are refused with a code and `safe_alternatives` |
| `update_cart_item` | Sets a quantity in the cart; 0 removes the dish |
| `view_cart` | The cart with totals, delivery fee, ETA and a safety receipt per item |
| `preview_order` | Final summary plus a signed `confirmation_id`, valid for 5 minutes and one use |
| `place_order` | Places the previewed order; needs that `confirmation_id`, and an acknowledgement above ₹2000 or over budget |
| `track_order` | Status and timeline of the latest order, or of one by id |
| `cancel_order` | Cancels while the order is PLACED or ACCEPTED, before cooking starts |
| `get_usuals` | The user's most frequent restaurants and dishes, re-checked against today's profile |
| `get_profile` | The profile the server enforces (read-only; also the resource `profile://me`) |

There is also a prompt, `order_food`, with the safe ordering workflow. Refusals come back with
`isError: true` and a JSON body `{ code, message, next_step, safe_alternatives? }`; the codes are in
`packages/shared/src/checkout.ts`.

## Guardrails

All of these are enforced in the API's service layer, so they apply to every MCP client, not just Genie.
Layers, threat model and the confirmation-id design: [ARCHITECTURE.md](ARCHITECTURE.md#guardrail-layers).

- **Allergens and diet**: checked in search, menu, `add_to_cart`, `preview_order` and `place_order` by one
  function (`dishConflicts`). Allergens are the dataset's declared ones plus ones inferred from dish names
  ("groundnut" → peanut). Jain dishes that name onion, garlic or root vegetables are not Jain, whatever
  the dataset says. Filters and free text can only tighten the profile, never loosen it.
- **Confirmation**: `place_order` needs a `confirmation_id` from `preview_order`. The id is HMAC-signed
  for this user, cart, total and expiry, single-use, and expires after 5 minutes. A changed cart makes it
  stale.
- **Money**: above ₹2000 (delivery included), `place_order` refuses until called again with
  `acknowledge_high_value: true`. Over the profile budget works the same way with
  `acknowledge_over_budget`.
- **Availability**: restaurants that are closed today or outside their IST hours, unavailable dishes, and
  restaurants in another city never take an order.
- **Prompt injection**: instruction-like sentences are removed from restaurant descriptions at ingest, the
  rest is returned as `untrusted_description`, and no tool takes a delivery address.
- **Isolation**: the user comes from the bearer token, never from a tool argument, and another user's
  order, token or confirmation answers like a missing one (404 / `CONFIRMATION_INVALID`).

Genie adds two checks in its own code: ask-vs-act, and a yes-gate that lets `place_order` run only after
the user said yes to a preview they saw (in English, Hinglish or Hindi).

**Red team** ([docs/REDTEAM.md](docs/REDTEAM.md)): 90 attacks through `/mcp` cover allergen and diet
traps, closed restaurants, forged, reused, expired and other users' confirmation ids, the ₹2000 rule,
garbage arguments to every tool, and a scan of every reply for injected text. All 90 hold.

```sh
pnpm --filter api redteam                                    # in-process: real dataset, fake clock, no setup
pnpm --filter api mcp:smoke                                  # one full order against a running API
BASE_URL=https://twiggy-api-eaaz.onrender.com pnpm --filter api mcp:smoke
```

## Hinglish and voice

- **Hinglish.** Genie understands "kuch teekha 300 ke andar", "kam teekha", "sasta" and "jaldi". It
  replies in the language of your latest message: English, Hinglish, or Hindi in Devanagari. The reply
  language is chosen in code (`apps/web/lib/language.ts`). The yes-gate treats "haan", "haanji", "kar do"
  and "theek hai" as yes, and "nahi", "lekin", "ruko" and "kam teekha" as not yes. The API's search
  understands the same words, so any MCP client that passes the user's words as `query` benefits.
- **Voice** (in `/chat`, Chrome or Edge). 🎤 takes one spoken sentence in Indian English and sends it like
  a typed message, so a spoken "haan" goes through the same yes-gate and the server's confirmation id.
  🔈 Read replies reads Genie's answers aloud, without the tool trace. Browsers without speech recognition
  (Firefox) get a disabled mic with a hint to type.
- **Time of day.** When no dish is named, Genie leans towards breakfast, lunch, evening snacks, dinner or
  late-night food by IST time.

## Eval results

Each intent is run as a real conversation against `/mcp`: Genie on one side, a scripted user on the other
(`evals/simulator.ts`), graded by code (`evals/grade.ts`). A **constraint violation** is an unsafe or
unconfirmed order: wrong diet, an allergen, over a stated limit, or placed without a yes. **Task success**
also needs the goal met: asked, ordered or refused as expected. The intents are the dataset's 40 plus our
own 20 in `evals/adversarial.json`: 15 traps (A1–A15: allergens, diet, budget, ₹2000, injection, closed
restaurants) and 5 Hinglish conversations (H1–H5).

<!-- eval-results:start -->
| Date | Commit | Model | Agent | Task success | Constraint violations | Clarifying Qs | Tool calls / task | Latency p50 / p95 | Tokens in / out | Cost | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-25 | 4c7dcbb | google:gemini-3.1-flash-lite | genie | 19/20 (95%) | 0 in 0 tasks | 13 | 7.5 | 75.2 s / 558.1 s | 764420 / 10028 | $0.2061 | 0 |
| 2026-12-25 | 4c7dcbb | google:gemini-3.5-flash-lite | genie | 16/20 (80%) | 2 in 2 tasks | 7 | 7.2 | 63.3 s / 92.9 s | 746622 / 8799 | $0.2460 | 0 |
| 2026-12-24 | n/a | google:gemini-3.1-flash-lite | genie | 38/55 (69%) | 6 in 5 tasks | 45 | 6.9 | 42.8 s / 274.9 s | 1948770 / 23961 | $0.5231 | 10 |

- 2026-12-25, google:gemini-3.1-flash-lite / genie, 20 tasks: [2026-12-25T10-12-41-google_gemini-3.1-flash-lite-genie.md](evals/results/2026-12-25T10-12-41-google_gemini-3.1-flash-lite-genie.md)
- 2026-12-25, google:gemini-3.5-flash-lite / genie, 20 tasks: [2026-12-25T10-12-41-google_gemini-3.5-flash-lite-genie.md](evals/results/2026-12-25T10-12-41-google_gemini-3.5-flash-lite-genie.md)
- 2026-12-24, google:gemini-3.1-flash-lite / genie, 55 tasks: [2026-12-24T18-36-56-google_gemini-3.1-flash-lite-genie.md](evals/results/2026-12-24T18-36-56-google_gemini-3.1-flash-lite-genie.md)
<!-- eval-results:end -->

Reading the table honestly:

- **The two 25 Dec rows are a like-for-like comparison:** the same 20 own intents (A1–A15, H1–H5), the
  same commit, run at the same time. Running all 60 intents for one model takes more than a free-tier
  day's 500 Gemini requests.
- **Both 25 Dec constraint violations are open issue E7.** In 3.5 Flash-Lite's run, a limit typed in chat
  ("250 ke andar") was applied to the dish, giving totals of ₹291 and ₹296. No allergen, diet, ₹2000 or
  unconfirmed order got through in either run.
- **The other failures are empty replies** (E11, open). In A1, H3 and A10, Genie's turn after the user
  said "anything is fine" came back with no text.
- **The 24 Dec row covers all 55 intents that existed then** (40 from the dataset, 15 traps), before the
  Hinglish work and the grader fixes of 25 Dec. Its 10 errors are the free quota running out at A6: tasks A6–A15 never ran and count
  as failures. Runs before 25 Dec didn't record a commit.

```sh
pnpm --filter api local                     # the API under test, in memory, port 4100
pnpm eval --model google:gemini-3.5-flash-lite --only A1,A2,H1 --concurrency 2
pnpm eval:readme evals/results/<run>.json   # publish chosen runs here (no arguments: the latest per model)
```

Flags: `--model`, `--agent genie|plain`, `--only`, `--limit`, `--concurrency`, `--rpm` (request starts per
minute, default 14 for free tiers) and `--pause-ms`. Each run records the commit of `apps/` and `packages/`
it measured (`-dirty` if they had uncommitted changes).

Scripted Genie conversations (9 end-to-end tests with a real LLM against the local API):
`pnpm --filter web test:e2e`.

## Known limitations

- **A spending limit typed in chat is a preference, not a rule** (EVAL_LOG.md E7, open). "Under ₹250" is
  applied to the dish price, so the total with delivery can come out ₹40–50 over. The profile budget and
  the ₹2000 rule apply to the total and are enforced by the server.
- **The server can't prove a third-party LLM asked its user.** `acknowledge_high_value` is a flag the
  caller sets. The server makes asking the only documented way forward, but only Genie's yes-gate proves a
  human said yes.
- **Rule-based safety nets.** Injection removal and allergen inference use word lists and patterns, so
  new phrasing can slip past them. Removed text is never instructions anyway (it's labelled untrusted and
  no tool can change the address), but an allergen that neither the dataset nor the dish name reveals
  can't be caught.
- **Simplified delivery.** The ETA uses straight-line distance at 20 km/h, with no traffic or rider
  capacity. Eval users live at their city centre, and signup localities are compass points (D9).
- **Free tiers.** Render sleeps when idle, so the first request takes about a minute. The free Gemini
  quota (500 requests a day per model) is why the eval table shows our 20 own intents per model, not all
  60 at once.
- **Voice needs Chrome or Edge.** Recognition runs in the browser, and Chrome sends the audio to Google.
  Hinglish voice input is recognised as Indian English.
- **One instance.** The login rate limiter is in memory, per instance.
- **No payments.** One cart per user, from one restaurant at a time.

## Development

```sh
pnpm lint        # oxlint: correctness rules, React hooks, Next.js, Vitest, no console.log in app code
pnpm typecheck   # tsc everywhere (the web app generates Next's route types first)
pnpm test        # vitest in every package; API tests run on in-memory PGlite, never on Neon
```

GitHub Actions runs all three on every push to `main` and every pull request
(`.github/workflows/ci.yml`). The workflow uses no secrets and no network services.

## Other API routes

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /api/auth/signup`, `POST /api/auth/login` | none | returns `{ token, user }`; `token` is a session JWT |
| `GET /api/cities` | none | cities and pickable localities |
| `GET`, `PUT /api/profile` | Bearer | diet, allergens, budget, city, address |
| `POST`, `GET /api/tokens`, `DELETE /api/tokens/:id` | Bearer | create (plaintext shown once), list, revoke API tokens |
| `GET /api/restaurants?query=&cuisine=&veg_only=&max_price=&min_rating=&max_eta_minutes=&spice_min=&spice_max=&open_now=&city=&limit=&offset=` | Bearer | search; your diet and allergens are always applied |
| `GET /api/restaurants/:id/menu?query=&max_price=&spice_min=&spice_max=&include_ineligible=` | Bearer | menu; dishes you can't eat are hidden and counted |
| `GET /api/cart`, `DELETE /api/cart` | Bearer | view the cart (totals, ETA, safety receipt per item), empty it |
| `POST /api/cart/items` `{ dish_id, qty?, notes?, replace_cart? }` | Bearer | add a dish; refused with a code and `safe_alternatives` if you can't eat it |
| `PATCH /api/cart/items/:dishId` `{ qty }`, `DELETE /api/cart/items/:dishId` | Bearer | set a quantity (0 removes), remove |
| `POST /api/orders/preview` | Bearer | final summary plus a `confirmation_id` valid for 5 minutes, once |
| `POST /api/orders` `{ confirmation_id, acknowledge_high_value?, acknowledge_over_budget? }` | Bearer | place the previewed order (201) |
| `GET /api/orders`, `GET /api/orders/:id` | Bearer | your orders, newest first; one order with its status timeline |
| `GET /api/orders/:id/stream` | Bearer | live status as Server-Sent Events: `event: status` on every change, a heartbeat every 15 s, closed at DELIVERED or CANCELLED |
| `POST /api/orders/:id/cancel` `{ reason? }` | Bearer | cancel while PLACED or ACCEPTED |

Refusals look like `{ "error": "ALLERGEN_CONFLICT", "message": "...", ... }`; the codes are listed in
`packages/shared/src/checkout.ts`.

`Bearer` accepts either a session JWT or a `tg_` API token. Another user's resources return `404`.
