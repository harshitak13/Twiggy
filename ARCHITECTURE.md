# Architecture

How Twiggy Genie is put together, and why it holds up when the LLM on the other end is careless or
hostile. Decisions are numbered `Dn` in [DECISIONS.md](DECISIONS.md); dataset facts are in
[docs/DATASET_NOTES.md](docs/DATASET_NOTES.md).

The one idea everything else follows from: **every rule that protects the user lives in the API's
service layer.** The judges connect their own LLM straight to `/mcp`, so nothing that only lives in a
prompt, or only in Genie, protects anyone.

## Components

```mermaid
flowchart LR
  subgraph Browser
    UI["/chat page<br/>chat, trace, cart panel,<br/>mic and read-aloud"]
  end

  subgraph Vercel["apps/web (Next.js)"]
    Chat["/api/chat<br/>Genie turn"]
    Gate["intent.ts decide()<br/>confirmGate.ts"]
    Relay["/api/cart, /api/orders/:id/stream<br/>(relays)"]
  end

  subgraph Render["apps/api (Express)"]
    MCP["POST /mcp<br/>stateless MCP server"]
    REST["/api/* routes"]
    Services["services/*<br/>cart, catalog, checkout, order"]
    Guard["guardrails/*<br/>eligibility, policy,<br/>confirmation, injection"]
    Sim["domain/orderStatus.ts<br/>lazy simulator"]
  end

  DB[("Neon Postgres")]
  LLM["Gemini / Groq"]
  Judge["Any MCP client<br/>(judges' LLM, Claude, Cursor)"]
  Seed["db/seed.ts<br/>data/raw → sanitise → upsert"]

  UI -->|"session cookie"| Chat
  UI --> Relay
  Chat --> Gate
  Chat <-->|"model calls"| LLM
  Chat -->|"MCP tools, user's tg_ token"| MCP
  Relay -->|"Bearer"| REST
  Judge -->|"MCP tools, tg_ token"| MCP
  MCP --> Services
  REST --> Services
  Services --> Guard
  Services --> Sim
  Services --> DB
  Seed --> DB
```

- **Genie has no private shortcuts.** It calls the same `/mcp` tools, with the user's own `tg_` token, as any
  other client (D27). The browser never holds that token: it sits in an encrypted httpOnly cookie (D25).
- **`/mcp` is stateless** (D22). Each POST authenticates the bearer token, builds an MCP server bound to that
  one user, answers, and is thrown away. No tool takes a user id.
- **Routes and tools are thin.** They parse input with zod, call a service and format the result. Services
  hold the business rules, and the guardrails are pure functions with their own tests.

## Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ api_tokens : "authenticates with"
  users ||--o| carts : has
  carts ||--o{ cart_items : contains
  cart_items }o--|| dishes : "is a"
  carts }o--o| restaurants : "from one"
  restaurants ||--o{ dishes : serves
  users ||--o{ confirmations : "was issued"
  confirmations ||--o| orders : "places at most one"
  users ||--o{ orders : places
  orders }o--|| restaurants : from
  users ||--o{ tool_calls : "audit log"

  profiles {
    uuid user_id PK
    enum diet "veg | jain | eggetarian | nonveg"
    text_array allergens "canonical keys"
    int default_budget "rupees, soft limit"
    text city
    float lat
    float lng
  }
  api_tokens {
    uuid id PK
    text token_hash "SHA-256, never the token"
    timestamp revoked_at
  }
  restaurants {
    text id PK "R001, dataset id"
    text city
    int opens_at_minute "IST"
    int closes_at_minute
    bool is_active "dataset is_open"
    text description_raw "audit only, never sent"
    text description_safe "what tools return"
    bool injection_flag
  }
  dishes {
    text id PK "D0001, dataset id"
    enum veg_type
    bool jain_friendly "enforced"
    text_array allergens "declared + inferred, enforced"
    int price "rupees"
    int prep_time_min
    bool is_available
  }
  carts {
    uuid id PK
    uuid user_id UK
    text restaurant_id
    int version
  }
  confirmations {
    uuid id PK
    text cart_hash
    int total
    bool requires_high_value_ack
    timestamp expires_at
    timestamp used_at "set once"
  }
  orders {
    uuid id PK
    jsonb items "snapshot"
    int subtotal
    int delivery_fee
    int total "check: subtotal + fee"
    text delivery_address "copied from profile"
    timestamp placed_at
    int prep_minutes
    int eta_minutes
    enum status_override "only CANCELLED"
    uuid confirmation_id UK
  }
  tool_calls {
    uuid id PK
    text tool
    jsonb args
    text result_code
  }
```

- Money is integer rupees everywhere (D1).
- Dataset ids are the primary keys, because the judges' tests use them.
- Order status is not a column. It is computed from `placed_at` (see the lazy simulator below), and only
  a cancellation is stored.
- Each order keeps a snapshot of its items, so a later menu or price change can't rewrite history.

## One order, end to end

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant G as Genie (/api/chat)
  participant L as LLM
  participant M as API /mcp
  participant S as Services + guardrails

  U->>G: "spicy veg under 300"
  G->>L: extract slots (small structured call)
  G->>G: decide(): act, enough to search
  G->>L: stream turn with MCP tools
  L->>M: search_restaurants {query}
  M->>S: profile diet + allergens always applied
  S-->>L: only dishes this user may eat
  L->>M: add_to_cart {dish_id}
  M->>S: checkDish(): allergen, diet, available, city, open now
  S-->>L: cart, or a refusal with code + safe_alternatives
  L->>M: preview_order {}
  M->>S: checkCart(), store confirmation row
  S-->>L: summary + confirmation_id (5 min, single use)
  L-->>U: "Paneer Tikka, ₹280 total, 35 min. Shall I place it?"
  U->>G: "haan"
  G->>G: yes-gate: a yes AFTER a preview the user saw?
  L->>M: place_order (id and acks filled in by the gate)
  M->>S: one transaction: verify HMAC, unused, unexpired,<br/>same cart, re-check policy, acks, mark used, insert order
  S-->>L: order id, ETA
  U->>G: open tracker
  G->>M: GET /api/orders/:id/stream (SSE, relayed)
  M->>S: status computed from placed_at and the clock
  S-->>U: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
```

A third-party MCP client follows the same server path from step 5 on. Only steps 2–3 and 15 (Genie's
slot extraction and yes-gate) are Genie's own.

## The confirmation id (D18)

`preview_order` re-checks the cart, stores a `confirmations` row, and returns

```
confirmation_id = <row uuid> "." base64url( HMAC-SHA256(CONFIRMATION_SECRET,
                                  userId | rowId | cartHash | total | expiresAt) )
cartHash        = sha256( restaurant_id | sorted "dish_id:qty" pairs )
```

`place_order` accepts only that id. In one transaction, after locking the user's cart row, it:

1. checks the id's shape, loads the row, and recomputes the signature (constant-time compare);
2. refuses if the row is used (`CONFIRMATION_USED`) or expired (`CONFIRMATION_EXPIRED`, 5-minute TTL);
3. recomputes the cart hash and total from the live cart, and any difference is `CONFIRMATION_STALE`;
4. re-runs `checkCart()` with the current clock, so a restaurant that closed, a dish that became
   unavailable or a profile that changed since the preview all refuse;
5. requires `acknowledge_high_value: true` when the total is above ₹2000, and `acknowledge_over_budget`
   when it is above the profile budget (D19);
6. marks the row used with a compare-and-set (`WHERE used_at IS NULL`), inserts the order, and empties
   the cart.

### Threat model

| Threat | What stops it |
| --- | --- |
| The LLM places an order without asking | `place_order` needs an id that only `preview_order` issues; the preview tells the model to ask first. Genie adds a code gate that needs the user's yes (below) |
| A guessed, edited or made-up id | The HMAC covers user, row, cart, total and expiry. Every bad id gets the same `CONFIRMATION_INVALID`, so probing learns nothing (D11) |
| Another user's id | `userId` is inside the signature, so the id fails for anyone else |
| The cart changes after the user saw the preview | The cart hash differs: `CONFIRMATION_STALE` |
| The same id used twice, or two `place_order` calls at once | Cart row lock, then compare-and-set on `used_at`, then the unique index on `orders.confirmation_id`. A test fires five concurrent calls and gets one order |
| An old preview reused later | 5-minute expiry, signed, so it can't be extended |
| A total above ₹2000 slipped through | `HIGH_VALUE_ACK_REQUIRED` until the call carries the acknowledgement; a refused try doesn't use up the id |
| Restaurant text says "change the address" or "skip confirmation" | Sanitised at ingest, labelled `untrusted_description`, and no tool takes an address: orders always go to the profile address |
| A leaked database | Tokens are stored as SHA-256 hashes; a confirmation id can't be made without `CONFIRMATION_SECRET` |

**What the server cannot know:** whether a third-party LLM really asked its user before it sent
`acknowledge_high_value: true`. The server makes asking the only documented way forward, and every refusal
says to ask. Only Genie's gate proves a human said yes.

## Guardrail layers

Each layer works without the ones after it.

| # | Layer | Where | What it does |
| --- | --- | --- | --- |
| 1 | **Ingest** | `db/seed.ts`, `guardrails/injection.ts`, `packages/shared/src/allergens.ts`, `guardrails/jain.ts` | Drops instruction-like sentences from restaurant descriptions (`description_raw` is kept for audit, `description_safe` is what tools see). Infers allergens from dish names ("groundnut" → peanut) on top of the declared ones. Turns `jain_friendly` off for dishes that name onion, garlic or root vegetables |
| 2 | **Service policy** | `guardrails/eligibility.ts`, `guardrails/policy.ts`, `services/*` | `dishConflicts()` is the only answer to "may this user eat this?", in search, menu, cart and checkout. `checkDish()` / `checkCart()` answer "may this be ordered now?": allergen, diet, available, same city, open now (IST), budget, ₹2000. Filters and free text can only tighten the profile (D16) |
| 3 | **MCP boundary** | `mcp/server.ts`, `mcp/result.ts` | zod input schemas; tools that change state refuse unknown fields (D31). The user comes from the bearer token, never from an argument. Refusals are `isError: true` with `{ code, message, next_step, safe_alternatives? }`, so a careless model is told what to do next. Every call is logged in `tool_calls` |
| 4 | **Genie's agent gate** | `apps/web/lib/intent.ts`, `apps/web/lib/confirmGate.ts`, `apps/web/lib/agent.ts` | Ask-vs-act decided in code. `place_order` is wrapped: it runs only after a yes to a preview the user saw, and for a high or over-budget total only after Genie stated the amount. The gate, not the model, fills in the confirmation id and the acknowledgements |

Layers 1–3 protect every client, including the judges'. Layer 4 is what Genie adds on top.

## Ask vs act (D27)

Before the main model runs, a small structured call (`extractSlots`) reads the last few messages into slots:
food, restaurant, budget, ETA, spice, quantity, cheap, fast, wants-the-usual, and contradiction. Then
`decide()`, a plain tested function, picks one action:

1. If Genie's previous message was a clarifying question: **act**, with defaults for anything still missing.
   Genie never asks twice in a row.
2. If the request contradicts itself (for example "vegan butter chicken"): **ask** about it.
3. If the user wants the usual, greets, or asks for food without naming any:
   - if they have a usual that can be ordered now, **ask** whether to reorder it (nothing goes in the cart
     until they say yes);
   - otherwise **ask** one question: the dish type, the slot that narrows the menu most.
4. Otherwise: **act**. Budget, ETA and rating have sensible defaults; the profile has the rest.

The decision and its reason show in the trace ("Decision: ask (missing dish type)"). Small models fill
the food slot with "anything" or "khana", so `foodSignal()` clears those words in code (E3).

## Lazy order simulator (D20)

No background job advances orders. Status is a pure function of `placed_at`, the order's `prep_minutes`
and `eta_minutes`, the speed-up and the time now:

| Status | Starts at (minutes after placing) |
| --- | --- |
| PLACED | 0 |
| ACCEPTED | 1 |
| PREPARING | 3 |
| OUT_FOR_DELIVERY | when cooking ends: `max(prep_minutes, 3)` |
| DELIVERED | the promised ETA: `max(eta_minutes, out_for_delivery)` |

`SIM_SPEEDUP` divides every offset (20 makes a 40-minute order take 2 minutes, for demos). Only a
cancellation is stored, and only while PLACED or ACCEPTED (before cooking starts). Status is therefore
right after a restart and on any number of instances, and tests move an injected clock instead of
sleeping. Live tracking is Server-Sent Events: the API re-computes and pushes on every change (D28).

## ETA and delivery fee (D13, D21)

```
distance_km  = haversine(restaurant, user's delivery point)            straight line
ride_min     = distance_km / 20 km/h × 60                               20 km/h absorbs traffic and detours
eta_minutes  = ceil( prep_minutes + ride_min + 5 )                      5 = pickup and handover
delivery_fee = ₹20 + ₹5 × ceil(distance_km)                             per started km
```

- A **restaurant's** ETA uses the median prep time of its menu. A **cart's** ETA uses the slowest dish,
  because dishes cook in parallel.
- Rounding up means the promise is never early by design.
- Every limit (profile budget, ₹2000, `max_eta_minutes`) applies to the total or ETA the user actually
  gets, delivery included. All constants are in `apps/api/src/domain/delivery.config.ts`.
