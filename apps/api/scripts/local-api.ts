// A complete local API for the Genie agent tests and for demos: the real dataset in an in-memory
// PGlite database and a pinned clock (lunchtime, so restaurants are open). It never touches Neon,
// and everything is gone when the process stops.
//   pnpm --filter api local          # http://localhost:4100
import { randomBytes } from "node:crypto";
import { createApp } from "../src/app.js";
import { loadDataset, upsertDataset } from "../src/db/importDataset.js";
import { createTestDb } from "../src/test/db.js";

const port = Number(process.env.PORT ?? 4100);
const now = new Date(process.env.NOW_OVERRIDE ?? "2026-12-23T13:00:00+05:30");
if (Number.isNaN(now.getTime())) throw new Error("NOW_OVERRIDE is not a valid date");

const db = await createTestDb();
await upsertDataset(db, loadDataset());

createApp({
  db,
  // Fresh secrets per run: tokens from an earlier run must not work against this one.
  jwtSecret: randomBytes(32).toString("hex"),
  confirmationSecret: randomBytes(32).toString("hex"),
  now: () => now,
  simSpeedup: 1,
  trustProxy: 0,
  corsOrigins: [],
}).listen(port, () => console.log(`local API on http://localhost:${port}, clock pinned at ${now.toISOString()}`));
