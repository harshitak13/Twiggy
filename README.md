# Twiggy Genie

Food ordering for India, three ways: a commerce API, a remote MCP server, and **Genie**, a chat agent
that uses the same MCP tools. Diet, allergen and budget rules are enforced by the server, so they hold
whichever LLM is on the other end.

| Part | Where |
| --- | --- |
| Commerce API + MCP server (Express, Drizzle, Postgres) | `apps/api` |
| Genie chat app (Next.js) | `apps/web` |
| Shared schemas and allergen ontology | `packages/shared` |

## Run it locally

```sh
pnpm install
cp apps/api/.env.example apps/api/.env      # then fill in DATABASE_URL and the secrets
pnpm --filter api db:push                   # create tables
pnpm --filter api seed                      # load 120 restaurants and 3,000 dishes
pnpm --filter api dev                       # http://localhost:4000
pnpm test
```

The Genie web app, in a second terminal:

```sh
cp apps/web/.env.example apps/web/.env.local  # then set SESSION_SECRET and an LLM key
pnpm --filter web dev                         # http://localhost:3000: sign up, set your profile, chat
```

Signing up creates an MCP token for you on the server; the browser only ever holds an encrypted,
httpOnly session cookie (DECISIONS.md D25). Genie calls the API's `/mcp` with that token: the same
tools and guardrails any MCP client gets, plus its own ask-vs-act rule and yes-gate (D27). Once an
order is placed, its status is pushed into the chat live (D28). Returning users are offered their usual,
re-checked against today's profile (D29).

Scripted Genie conversations (real LLM, local in-memory API, never Neon):

```sh
pnpm --filter api local      # full dataset in PGlite, clock starts at 13:00 IST, http://localhost:4100
                             # (SIM_SPEEDUP=20 for demos: an order is delivered in about 2 minutes)
pnpm --filter web test:e2e   # 9 conversations. E2E_MODEL=google:gemini-3.5-flash-lite picks the model,
                             # E2E_VERBOSE=1 prints transcripts, E2E_PAUSE_MS spaces tests for free tiers
```

Deploying: see [docs/DEPLOY.md](docs/DEPLOY.md) (Render or Railway, env vars, live smoke test).

## Hinglish and voice

- **Hinglish.** Genie understands "kuch teekha 300 ke andar", "kam teekha", "sasta", "jaldi", and replies in
  the language of your latest message (English, Hinglish, or Hindi in Devanagari). The reply language is
  chosen in code (`apps/web/lib/language.ts`), and the yes-gate knows "haan", "haanji", "kar do", "theek
  hai" as yes, and "nahi", "lekin", "ruko", "kam teekha" as not yes. The API's search understands the
  same words, so any MCP client that passes the user's words as `query` benefits (`domain/searchQuery.ts`).
- **Voice** (in `/chat`, Chrome or Edge). 🎤 speaks one sentence in Indian English and sends it like a
  typed message, so a spoken "haan" goes through the same yes-gate and the server's confirmation id. 🔈 Read
  replies reads Genie's answers aloud, without the tool trace. Browsers without speech recognition (Firefox)
  get a disabled mic with a hint to type. Speech is handled by the browser (Chrome sends audio to Google's
  speech service), never by our servers.
- **Time of day.** With no dish named, Genie leans towards breakfast, lunch, evening snacks, dinner or
  late-night food by the IST clock.

## Eval results

Every dataset intent (40) and our 20 own ones (`evals/adversarial.json`: 15 traps A1-A15 and 5 Hinglish
conversations H1-H5), run as real
conversations against `/mcp` and graded by code (`evals/grade.ts`). A constraint violation is an
unsafe or unconfirmed order; task success also needs the goal met (asked, ordered or refused as
expected). Run with `pnpm --filter api local` and then `pnpm eval` (`--model`, `--agent genie|plain`,
`--only 3,6,A9`, `--limit`, `--concurrency`, `--rpm` (request starts per minute, default 14 for the free tier), `--pause-ms`); `pnpm eval:readme` refreshes this table.

<!-- eval-results:start -->
| Model | Agent | Task success | Constraint violations | Clarifying Qs | Tool calls / task | Latency p50 / p95 | Tokens in / out | Cost | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| google:gemini-3.1-flash-lite | genie | 38/55 (69%) | 6 in 5 tasks | 45 | 6.9 | 42.8 s / 274.9 s | 1948770 / 23961 | $0.5231 | 10 |

- google:gemini-3.1-flash-lite / genie: [2026-12-24T18-36-56-google_gemini-3.1-flash-lite-genie.md](evals/results/2026-12-24T18-36-56-google_gemini-3.1-flash-lite-genie.md)
<!-- eval-results:end -->

## Getting a test token

`POST /api/eval/token` creates a fresh user with the profile you send and returns an API token for them.
It needs no login. Use the token as a Bearer token on `/mcp` and on every `/api` route.

```sh
curl -s -X POST http://localhost:4000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tg_..."}
```

Then use it:

```sh
curl -s http://localhost:4000/api/profile -H 'Authorization: Bearer tg_...'
# {"diet":"veg","allergens":["peanut"],"defaultBudget":500,"city":"Bengaluru",
#  "addressLine":"Bengaluru city centre","lat":12.968...,"lng":77.587...}
```

Request fields:

| Field | Required | Values |
| --- | --- | --- |
| `diet` | yes | `veg`, `jain`, `eggetarian`, `nonveg` (any case) |
| `allergens` | no (default `[]`) | `gluten`, `dairy`, `peanut`, `tree_nut`, `soy`, `egg`, `shellfish`, `fish`, `sesame`, `mustard`; common synonyms are accepted and normalised (`"groundnut"` → `peanut`, `"nuts"` → `peanut` + `tree_nut`, `"dahi"` → `dairy`) |
| `city` | yes | `Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune` (any case) |
| `budget` | no | whole rupees |

Every call creates a new user, so calls are independent and safe to retry. The delivery address is the
centre of the chosen city. An unknown city or allergen returns `400` with the valid values listed.

## Connecting an MCP client

The MCP server is at `http://localhost:4000/mcp` (Streamable HTTP, stateless). Every request needs
`Authorization: Bearer tg_...`, a token from `POST /api/eval/token` (above) or `POST /api/tokens`.

| Tool | What it does |
| --- | --- |
| `search_restaurants`, `get_menu` | find food the user may eat (diet and allergens always applied) |
| `add_to_cart`, `update_cart_item`, `view_cart` | build the cart; unsafe dishes are refused with `safe_alternatives` |
| `preview_order` -> `place_order` | summary + `confirmation_id`, then place after the user says yes |
| `track_order`, `cancel_order` | status timeline; cancel before cooking starts |
| `get_usuals` | the user's top restaurants and dishes by frequency and recency, re-checked against today's profile |
| `get_profile` | the profile the server enforces (read-only); also the resource `profile://me` |

There is also a prompt, `order_food`, with the safe ordering workflow. Refusals come back with
`isError: true` and a JSON body `{ code, message, next_step, safe_alternatives? }` in the text block.

**Smoke test** (needs the API running and some restaurants open; outside 10:00 to 23:00 IST set
`NOW_OVERRIDE` in `apps/api/.env`):

```sh
pnpm --filter api mcp:smoke                                  # against http://localhost:4000
BASE_URL=https://your-deployment pnpm --filter api mcp:smoke
```

**Red team** (`docs/REDTEAM.md`): 90 attacks through `/mcp` (allergen and diet traps, closed restaurants,
forged, reused, expired and other users' confirmation ids, the ₹2000 rule, garbage arguments to every tool,
and a scan of every reply for injected restaurant text). It needs no running API: it starts one in-process.

```sh
pnpm --filter api redteam                                    # in-process, real dataset, fake clock
BASE_URL=https://your-deployment pnpm --filter api redteam   # clock and fixture cases skipped
```

**MCP Inspector**: run `npx @modelcontextprotocol/inspector`, choose transport *Streamable HTTP*, URL
`http://localhost:4000/mcp`, and under *Authentication* add the header `Authorization` with value
`Bearer tg_...`. Or from the command line:

```sh
npx @modelcontextprotocol/inspector --cli http://localhost:4000/mcp --transport http \
  --header "Authorization: Bearer tg_..." --method tools/list
```

**Claude Desktop**: its custom-connector screen expects OAuth, so bridge the bearer token with
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote). In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:4000/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer tg_..." }
    }
  }
}
```

(The header value goes through `env` because some platforms split arguments on the space in "Bearer tg_".
For a non-localhost `http://` URL, add `"--allow-http"` to `args`.)

**Cursor**: in `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:4000/mcp",
      "headers": { "Authorization": "Bearer tg_..." }
    }
  }
}
```

**Claude Code**:

```sh
claude mcp add --transport http twiggy http://localhost:4000/mcp --header "Authorization: Bearer tg_..."
```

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
