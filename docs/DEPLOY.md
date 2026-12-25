# Deploying the API

The API (`apps/api`, which also serves the MCP endpoint `/mcp`) runs as one Node 24 web service. The
database is the existing Neon project. No Dockerfile is needed: both Render and Railway build a pnpm
workspace natively.

How it runs in production (DECISIONS.md D4, D24):

- **Build:** `pnpm install --frozen-lockfile --filter "api..."` then `pnpm --filter api build`. `build` is
  `tsc` in check-only mode: a type error fails the deploy. There is no `dist/`; tsx compiles on start (under
  a second).
- **Start:** `cd apps/api && node --import tsx src/index.ts`. It listens on `PORT` (set by the platform).
- **Health check:** `GET /health` returns `{"ok":true}` without touching the database, so a slow or asleep
  database never gets the service restarted.
- **Schema and data:** a one-off command run from your laptop, not part of the deploy (step 1).

## Environment variables

| Name | Required | Value |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon **pooled** connection string (host contains `-pooler`), ending `?sslmode=verify-full` |
| `JWT_SECRET` | yes | 32+ random characters (`openssl rand -base64 32`) |
| `CONFIRMATION_SECRET` | yes | 32+ random characters, different from `JWT_SECRET` |
| `TRUST_PROXY` | yes | `1` (one platform proxy in front of us; makes rate limits per client) |
| `CORS_ORIGINS` | once the web app is live | the Genie URL, e.g. `https://twiggy-genie-sigma-virid.vercel.app` (comma-separated for several) |
| `PORT` | no | set by the platform; don't override |
| `SIM_SPEEDUP` | no | `1` for real time; `10` for a demo where an order is delivered in ~3 minutes |
| `NOW_OVERRIDE` | no | pins the clock, e.g. `2026-12-27T13:00:00+05:30`. Every restaurant is closed 02:00 to 10:00 IST; see DECISIONS.md D14 before setting it on the eval deployment |

The API refuses to start if a required variable is missing or a secret is shorter than 32 characters: check
the deploy logs for the zod message.

## 1. Database (once, and after every schema change)

From your laptop, with `apps/api/.env` pointing at Neon:

```sh
pnpm --filter api db:setup     # drizzle-kit push (shows the diff and asks before anything destructive), then the seed
```

The seed upserts, so re-running it is safe. It prints the guardrail report (120 restaurants, 3,000 dishes,
8 injection descriptions flagged). The deploy itself never changes the schema.

## 2a. Render

1. Push the repo to GitHub.
2. Render dashboard -> **New** -> **Blueprint** -> pick the repo. Render reads [`render.yaml`](../render.yaml):
   region Singapore (next to Neon), build and start commands, health check, `TRUST_PROXY=1`, and generated
   values for `JWT_SECRET` and `CONFIRMATION_SECRET`.
3. When asked, paste `DATABASE_URL`. Leave `CORS_ORIGINS` empty until the web app is deployed.
4. Wait for **Live**, then: `curl https://<service>.onrender.com/health` -> `{"ok":true}`.

If the build fails at `corepack enable pnpm`, replace that part of the build command with
`npm install -g pnpm@12.30.1`.

**Free plan sleeps** after about 15 idle minutes, and the first request then waits for a cold start
(tens of seconds), long enough for a judge's client to time out. Either use a paid instance for judging
week, or add an uptime ping: on [cron-job.org](https://cron-job.org), create a job that GETs
`https://<service>.onrender.com/health` every 10 minutes.

## 2b. Railway (alternative, no sleeping)

1. **New project** -> **Deploy from GitHub repo** -> pick the repo.
2. Service **Settings**:
   - Root directory: leave empty (the repo root; it's a pnpm workspace).
   - Build command: `pnpm install --frozen-lockfile --filter "api..." && pnpm --filter api build`
   - Start command: `cd apps/api && node --import tsx src/index.ts`
   - Healthcheck path: `/health`
   - Region: Southeast Asia (Singapore).
3. **Variables**: add the table above (`TRUST_PROXY=1`; generate the two secrets yourself).
4. **Networking** -> **Generate domain**, then `curl https://<domain>/health`.

Railway picks Node 24 from `.node-version` and pnpm from `packageManager` in the root `package.json`.

## 3. Check the live deployment

```sh
# the whole ordering flow plus the three refusals, over MCP, as a judge connects
BASE_URL=https://<your-api> pnpm --filter api mcp:smoke
```

It needs open restaurants (10:00 to 23:00 IST for most). Then connect a real client to
`https://<your-api>/mcp` with a fresh token from `POST /api/eval/token` (README, "Connecting an MCP
client"); with Claude Desktop through `mcp-remote` an `https://` URL needs no extra flag.

## Behind the platform proxy

- **MCP replies are plain JSON**, not SSE streams (`enableJsonResponse`, stateless; DECISIONS.md D22), so
  there's no long-lived stream for a proxy to buffer or cut. `/mcp` responses also carry
  `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`, in case any proxy ever sees a stream.
  `GET /mcp` (the optional server-to-client stream) answers 405, which MCP clients treat as "not offered".
- **Keep-alive:** Node closes idle connections after 65 s (its default is 5 s), longer than the proxies'
  idle timeout, so a proxy never reuses a socket we're closing (a source of random 502s).
- **Client IPs:** `TRUST_PROXY=1` makes `req.ip` the real client, so the eval-token and login rate limits
  apply per client instead of to everyone at once.
- **Deploys:** on SIGTERM the server stops accepting connections, lets in-flight requests finish (up to
  10 s), then closes the database pool.
- **Neon idle disconnects** are logged and replaced, not fatal (`pool.on("error")` in `src/db/client.ts`).
