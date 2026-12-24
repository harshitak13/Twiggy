import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "./schema.js";

// Services accept this driver-neutral type, so production passes node-postgres and tests
// pass in-memory PGlite (src/test/db.ts) without any code change.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

// node-postgres over plain TCP (not Neon's HTTP driver) because we need real transactions
// for checkout; Neon accepts normal Postgres connections. See DECISIONS.md D5.
const Env = z.object({ DATABASE_URL: z.string().url() });

export function createDb() {
  const { DATABASE_URL } = Env.parse(process.env);
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  // Neon closes idle connections (and suspends the whole database when idle). pg reports that as an
  // 'error' event on the pool, and an unhandled 'error' event kills Node. Log it instead: the pool
  // drops the dead client and opens a new one on the next query.
  pool.on("error", (error) => {
    console.error("postgres pool: idle client error", error.message);
  });
  const db: Db = drizzle(pool, { schema });
  return { db, pool };
}
