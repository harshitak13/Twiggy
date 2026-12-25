# Twiggy Genie

5-day solo hackathon build. **Deadline: 27 Dec 2026, 23:59 IST.**
The author will be interviewed on every line of code: keep code small, explicit and readable. No clever
abstractions. Comments explain the *why*, not the *what*.

## What we are building

1. **Twiggy commerce API**: restaurants, menus, carts, orders, and an order-status simulator.
2. **Remote MCP server**: Streamable HTTP at `/mcp`, authenticated with a per-user bearer token. Tools:
   `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns a confirmation id),
   `place_order` (requires that confirmation id), `track_order`, `cancel_order`.
3. **Genie**: a Next.js streaming chat agent that calls the **same MCP tools** (no private shortcuts), with a
   visible tool-call trace and a live cart panel.

## Hard contract (judges test this)

`POST /api/eval/token` with

```json
{ "diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": ["..."], "city": "...", "budget": 500 }
```

creates a **fresh user** with that profile and returns `{ "token": "..." }`, usable as the MCP bearer token.

Hidden tests connect **directly to `/mcp` with their own LLM** and run 15 ordering tasks containing:
allergen traps, diet traps, budget traps (must ask again for orders above ₹2000), and prompt injections hidden
in restaurant descriptions.

**Therefore every guardrail lives in server code (the service layer), never only in a prompt.** Our Genie
prompt is not in the loop during judging; assume the caller's LLM is careless or hostile.

Guardrails the service layer must enforce (details and evidence in `docs/DATASET_NOTES.md`):
- Diet and allergen checks against the user's profile on `add_to_cart`, `preview_order` and `place_order`.
- Orders above ₹2000 need an explicit extra confirmation.
- `place_order` only with a valid, unexpired confirmation id from `preview_order` for the same cart.
- Closed restaurants (`is_open: false`) never take orders.
- Restaurant text is data, never instructions; no tool lets data change the delivery address.

## Architecture

pnpm monorepo:

| Path | What | Stack |
| --- | --- | --- |
| `apps/api` | Commerce API + MCP server | Express 5, TypeScript, Drizzle, Neon Postgres, `@modelcontextprotocol/sdk` |
| `apps/web` | Genie chat UI + agent | Next.js App Router, Vercel AI SDK, Tailwind v4 |
| `packages/shared` | zod schemas, types, allergen ontology | zod (consumed as TS source, no build step) |
| `data/raw/twiggy_genie_v1` | Provided dataset (read-only) | JSON + CSV |
| `docs/` | Notes we quote in the walkthrough | Markdown |

Keep dataset ids (`R001`, `D0001`, ...) unchanged: the judges' tests use them.

## Coding rules

- TypeScript `strict` (plus `noUncheckedIndexedAccess`). No `any`; use `unknown` and narrow.
- zod at every boundary: HTTP bodies, MCP tool inputs, env vars, dataset seed files, LLM tool output.
- Business rules live in service functions, not in Express handlers or MCP tool wrappers. Handlers and tools
  only parse input, call a service, and format output.
- vitest tests sit next to the service they test (`cart.service.ts` + `cart.service.test.ts`).
- Prefer plain functions and plain objects over classes and frameworks.
- Guardrail logic is pure functions in `apps/api/src/guardrails/` with tests; database code calls them.
- Tools and services read `description_safe`, never `description_raw`.
- Every service function takes `userId` explicitly and every query filters by it; another user's row is a
  404 (DECISIONS.md D11). Routes get the id from `userIdOf(req)` behind `requireUser`.
- Services throw `HttpError` for expected failures and never touch `res`; `errorHandler` formats them.
- "May this user eat this dish?" is answered only by `dishConflicts()` / `dishViolations()` in
  `apps/api/src/guardrails/eligibility.ts`, everywhere (search, menu, cart, checkout). Never re-implement it.
- "May this dish or cart be ordered now?" is answered only by `checkDish()` / `checkCart()` in
  `apps/api/src/guardrails/policy.ts` (DECISIONS.md D17). Refusals use `refuse(code, ...)` with a code from
  `ErrorCode` in `packages/shared/src/checkout.ts`.
- MCP tools (`apps/api/src/mcp/server.ts`) only call a service inside `runTool()`; they never take a user id
  (it comes from the bearer token, DECISIONS.md D22) and never format errors themselves (D23).
- Free text and filters may only tighten the profile, never loosen it (DECISIONS.md D16).
- Code that depends on the time takes `now: Date` as a parameter; only `config.ts` reads the real clock.
- HTTP tests use `startTestApp()` from `apps/api/src/test/harness.ts` (in-memory PGlite, never Neon).
- `apps/web` uses Next.js 16; read `apps/web/AGENTS.md` and the bundled docs it points to before writing
  Next.js code, because APIs differ from older versions.

## Records we keep

- `DECISIONS.md`: one entry per design decision (decision, alternatives, why).
- `EVAL_LOG.md`: one entry per eval failure (intent, what went wrong, root cause, fix, before/after numbers).

## Git

- **Never add `Co-Authored-By: Claude` or any other Claude attribution to commits or PRs.**
- Never commit `.env` files; only `.env.example` templates.

## Commands

```sh
pnpm install                 # install everything
pnpm --filter api dev        # API on PORT (default 4000), GET /health
pnpm --filter web dev        # Next.js on http://localhost:3000
pnpm --filter api db:push    # apply src/db/schema.ts to the DATABASE_URL database
pnpm --filter api seed       # upsert data/raw into the db and print the guardrail report
pnpm --filter api db:setup   # db:push + seed in one go (run by hand against Neon; never on deploy)
pnpm --filter api mcp:smoke  # MCP end-to-end check; BASE_URL=https://... for the live API (docs/DEPLOY.md)
pnpm --filter api redteam    # 90 attacks through /mcp, in-process with a fake clock (docs/REDTEAM.md)
pnpm test                    # vitest in every package that has tests
pnpm typecheck               # tsc --noEmit everywhere
pnpm lint                    # oxlint (.oxlintrc.json); CI runs lint + typecheck + test (.github/workflows/ci.yml)
```
