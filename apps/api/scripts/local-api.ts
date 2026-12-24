// A complete local API for the Genie agent tests and for demos: the real dataset in an in-memory
// PGlite database and a clock that starts at lunchtime (so restaurants are open). It never touches
// Neon, and everything is gone when the process stops.
//   pnpm --filter api local                    # http://localhost:4100
//   SIM_SPEEDUP=20 pnpm --filter api local     # orders go PLACED -> DELIVERED in about 2 minutes
import { randomBytes } from "node:crypto";
import { createApp } from "../src/app.js";
import { loadDataset, upsertDataset } from "../src/db/importDataset.js";
import { createTestDb } from "../src/test/db.js";

const port = Number(process.env.PORT ?? 4100);
const start = new Date(process.env.NOW_OVERRIDE ?? "2026-12-23T13:00:00+05:30");
if (Number.isNaN(start.getTime())) throw new Error("NOW_OVERRIDE is not a valid date");
const simSpeedup = Number(process.env.SIM_SPEEDUP ?? 1);
if (!(simSpeedup > 0)) throw new Error("SIM_SPEEDUP must be a positive number");

// The clock starts at `start` and then runs in real time. Fixed would be simpler, but then a placed
// order would never move on and live tracking (GET /api/orders/:id/stream) couldn't be seen.
const startedAt = Date.now();
const now = () => new Date(start.getTime() + (Date.now() - startedAt));

const db = await createTestDb();
await upsertDataset(db, loadDataset());

createApp({
  db,
  // Fresh secrets per run: tokens from an earlier run must not work against this one.
  jwtSecret: randomBytes(32).toString("hex"),
  confirmationSecret: randomBytes(32).toString("hex"),
  now,
  simSpeedup,
  trustProxy: 0,
  corsOrigins: [],
}).listen(port, () => console.log(`local API on http://localhost:${port}, clock started at ${start.toISOString()}, SIM_SPEEDUP ${simSpeedup}`));
