import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { z } from "zod";
import * as schema from "./schema.js";

// node-postgres over plain TCP (not Neon's HTTP driver) because we need real transactions
// for checkout; Neon accepts normal Postgres connections. See DECISIONS.md D5.
const Env = z.object({ DATABASE_URL: z.string().url() });

export function createDb() {
  const { DATABASE_URL } = Env.parse(process.env);
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  return { db: drizzle(pool, { schema }), pool };
}

export type Db = ReturnType<typeof createDb>["db"];
