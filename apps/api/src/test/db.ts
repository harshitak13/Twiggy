import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import * as schema from "../db/schema.js";
import type { Db } from "../db/client.js";

// Tests run against PGlite: real Postgres compiled to WASM, in memory. Each call gives a fresh,
// empty database with our exact schema, so tests are isolated, fast, and never touch Neon.
export async function createTestDb(): Promise<Db> {
  const client = new PGlite();
  const db = drizzle(client, { schema });

  // Diff "empty" against our schema to get the CREATE statements drizzle-kit push would run.
  const empty = generateDrizzleJson({});
  const target = generateDrizzleJson(schema);
  for (const statement of await generateMigration(empty, target)) {
    await client.exec(statement);
  }
  return db;
}
