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

## Other API routes

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /api/auth/signup`, `POST /api/auth/login` | none | returns `{ token, user }`; `token` is a session JWT |
| `GET /api/cities` | none | cities and pickable localities |
| `GET`, `PUT /api/profile` | Bearer | diet, allergens, budget, city, address |
| `POST`, `GET /api/tokens`, `DELETE /api/tokens/:id` | Bearer | create (plaintext shown once), list, revoke API tokens |
| `GET /api/orders/:id` | Bearer | one of your orders |
| `GET /api/restaurants?query=&cuisine=&veg_only=&max_price=&min_rating=&max_eta_minutes=&spice_min=&spice_max=&open_now=&city=&limit=&offset=` | Bearer | search; your diet and allergens are always applied |
| `GET /api/restaurants/:id/menu?query=&max_price=&spice_min=&spice_max=&include_ineligible=` | Bearer | menu; dishes you can't eat are hidden and counted |

`Bearer` accepts either a session JWT or a `tg_` API token. Another user's resources return `404`.
