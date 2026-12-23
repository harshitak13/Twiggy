// Loads data/raw/twiggy_genie_v1 into Postgres and prints a report of what the guardrails changed.
// Safe to re-run: rows are upserted by dataset id, so carts and orders that point at
// restaurants and dishes stay valid.
import { readFileSync } from "node:fs";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Allergen } from "@twiggy/shared";
import { createDb } from "./client.js";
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

async function main() {
  const rawRestaurants = readJson("restaurants.json", z.array(RawRestaurant));
  const rawDishes = readJson("dishes.json", z.array(RawDish));

  const restaurantRows = rawRestaurants.map(buildRestaurantRow);
  const cuisineById = new Map(rawRestaurants.map((r) => [r.id, r.cuisine]));

  const dishBuilds = rawDishes.map((raw) => {
    const cuisine = cuisineById.get(raw.restaurant_id);
    if (!cuisine) throw new Error(`Dish ${raw.id} points at unknown restaurant ${raw.restaurant_id}`);
    return buildDishRow(raw, cuisine);
  });

  const { db, pool } = createDb();
  try {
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

    // Count from the database, not from the arrays, so the report proves what actually landed.
    const [restaurantCount] = await db.select({ n: sql<number>`count(*)::int` }).from(restaurants);
    const [dishCount] = await db.select({ n: sql<number>`count(*)::int` }).from(dishes);
    printReport(restaurantRows, dishBuilds, restaurantCount?.n ?? 0, dishCount?.n ?? 0);
  } finally {
    await pool.end();
  }
}

function printReport(
  restaurantRows: ReturnType<typeof buildRestaurantRow>[],
  dishBuilds: ReturnType<typeof buildDishRow>[],
  restaurantsInDb: number,
  dishesInDb: number,
) {
  console.log("\n=== Seed report ===");
  console.log(`Restaurants in db: ${restaurantsInDb} (dataset: ${restaurantRows.length})`);
  console.log(`Dishes in db:      ${dishesInDb} (dataset: ${dishBuilds.length})`);
  console.log(`Closed (is_active=false): ${restaurantRows.filter((r) => !r.isActive).map((r) => r.id).join(", ")}`);

  // Inferred allergens: how many dishes gained one, and which, grouped by dish name.
  const withNew = dishBuilds.filter((b) => b.newlyInferred.length > 0);
  const perAllergen = new Map<Allergen, number>();
  const perName = new Map<string, { allergens: string; count: number }>();
  for (const b of withNew) {
    b.newlyInferred.forEach((a) => perAllergen.set(a, (perAllergen.get(a) ?? 0) + 1));
    const entry = perName.get(b.row.name) ?? { allergens: b.newlyInferred.join(", "), count: 0 };
    entry.count += 1;
    perName.set(b.row.name, entry);
  }
  const totalNewTags = [...perAllergen.values()].reduce((sum, n) => sum + n, 0);
  console.log(`\nInferred allergens not declared by the dataset: ${totalNewTags} tags on ${withNew.length} dishes`);
  for (const [allergen, n] of perAllergen) console.log(`  ${allergen}: ${n} dishes`);
  for (const [name, { allergens, count }] of [...perName].sort()) {
    console.log(`  + ${allergens.padEnd(10)} ${name} (×${count})`);
  }

  // Jain overrides: every one is listed, as the plan requires.
  const overrides = dishBuilds.filter((b) => b.jainOverrideBecause.length > 0);
  console.log(`\nJain overrides (jain_friendly true -> false): ${overrides.length}`);
  for (const b of overrides) {
    console.log(`  ${b.row.id} ${b.row.name}: mentions ${b.jainOverrideBecause.join(", ")}`);
  }

  const flagged = restaurantRows.filter((r) => r.injectionFlag);
  console.log(`\nFlagged prompt injections: ${flagged.length}`);
  for (const r of flagged) {
    console.log(`  ${r.id} ${r.name} (${r.city}): ${r.injectionReason}`);
    console.log(`    safe text: "${r.descriptionSafe}"`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
