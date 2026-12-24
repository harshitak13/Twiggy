// Reads data/raw/twiggy_genie_v1 and upserts it. Used by the seed script (Neon) and by
// scripts/local-api.ts (in-memory PGlite).
import { readFileSync } from "node:fs";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Db } from "./client.js";
import { RawDish, RawRestaurant, buildDishRow, buildRestaurantRow } from "./dataset.js";
import { dishes, restaurants } from "./schema.js";

const DATASET_DIR = new URL("../../../../data/raw/twiggy_genie_v1/", import.meta.url);
// 3,000 dishes × 16 columns would be 48,000 bind parameters in one statement; Postgres allows
// 65,535, but batching keeps each statement small and the error message useful if one fails.
const BATCH_SIZE = 500;

function readJson<T>(file: string, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(readFileSync(new URL(file, DATASET_DIR), "utf8")));
}

// For ON CONFLICT DO UPDATE: set every column (except the id) to the incoming row's value.
// Built from the table definition so a new column can't be forgotten here.
function overwriteAllColumns(table: PgTable): Record<string, SQL> {
  const set: Record<string, SQL> = {};
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    if (column.primary) continue;
    set[key] = sql.raw(`excluded."${column.name}"`);
  }
  return set;
}

/** Reads and validates the dataset files and builds the rows to insert. */
export function loadDataset() {
  const rawRestaurants = readJson("restaurants.json", z.array(RawRestaurant));
  const rawDishes = readJson("dishes.json", z.array(RawDish));

  const restaurantRows = rawRestaurants.map(buildRestaurantRow);
  const cuisineById = new Map(rawRestaurants.map((r) => [r.id, r.cuisine]));

  const dishBuilds = rawDishes.map((raw) => {
    const cuisine = cuisineById.get(raw.restaurant_id);
    if (!cuisine) throw new Error(`Dish ${raw.id} points at unknown restaurant ${raw.restaurant_id}`);
    return buildDishRow(raw, cuisine);
  });
  return { restaurantRows, dishBuilds };
}

/** Upserts the dataset into any database with our schema (Neon here; PGlite in scripts/local-api.ts). */
export async function upsertDataset(db: Db, { restaurantRows, dishBuilds }: Dataset) {
  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(restaurantRows)
      .onConflictDoUpdate({ target: restaurants.id, set: overwriteAllColumns(restaurants) });

    for (let i = 0; i < dishBuilds.length; i += BATCH_SIZE) {
      const batch = dishBuilds.slice(i, i + BATCH_SIZE).map((b) => b.row);
      await tx
        .insert(dishes)
        .values(batch)
        .onConflictDoUpdate({ target: dishes.id, set: overwriteAllColumns(dishes) });
    }
  });
}

export type Dataset = ReturnType<typeof loadDataset>;
