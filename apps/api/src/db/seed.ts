// Loads data/raw/twiggy_genie_v1 into Postgres and prints a report of what the guardrails changed.
// Safe to re-run: rows are upserted by dataset id, so carts and orders that point at
// restaurants and dishes stay valid.
import { sql } from "drizzle-orm";
import type { Allergen } from "@twiggy/shared";
import { createDb } from "./client.js";
import { loadDataset, upsertDataset } from "./importDataset.js";
import type { buildDishRow, buildRestaurantRow } from "./dataset.js";
import { dishes, restaurants } from "./schema.js";

async function main() {
  const dataset = loadDataset();
  const { restaurantRows, dishBuilds } = dataset;
  const { db, pool } = createDb();
  try {
    await upsertDataset(db, dataset);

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
