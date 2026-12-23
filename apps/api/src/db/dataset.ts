import { z } from "zod";
import { Allergen, VegType, inferAllergens, mergeAllergens } from "@twiggy/shared";
import { sanitiseDescription } from "../guardrails/injection.js";
import { findNonJainIngredients } from "../guardrails/jain.js";
import type { dishes, restaurants } from "./schema.js";

// Shapes of data/raw/twiggy_genie_v1/*.json, exactly as documented in docs/DATASET_NOTES.md.
// Parsing with zod means a surprise in the data stops the seed instead of reaching the db.

export const RawRestaurant = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});
export type RawRestaurant = z.infer<typeof RawRestaurant>;

export const RawDish = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: VegType,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  // Declared tags are already canonical keys; an unknown tag fails here, loudly.
  allergens: z.array(Allergen),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});
export type RawDish = z.infer<typeof RawDish>;

/** "18:00-02:00" -> { opensAtMinute: 1080, closesAtMinute: 120 } */
export function parseOpenHours(hours: string): { opensAtMinute: number; closesAtMinute: number } {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(hours);
  if (!match) throw new Error(`Unrecognised open_hours: "${hours}"`);
  const [, oh, om, ch, cm] = match.map(Number) as [number, number, number, number, number];
  if (oh > 23 || ch > 23 || om > 59 || cm > 59) throw new Error(`Invalid time in open_hours: "${hours}"`);
  return { opensAtMinute: oh * 60 + om, closesAtMinute: ch * 60 + cm };
}

export function buildRestaurantRow(raw: RawRestaurant): typeof restaurants.$inferInsert {
  const sanitised = sanitiseDescription(raw.description);
  return {
    id: raw.id,
    name: raw.name,
    city: raw.city,
    cuisine: raw.cuisine,
    lat: raw.lat,
    lng: raw.lng,
    rating: raw.rating,
    priceBand: raw.price_band,
    ...parseOpenHours(raw.open_hours),
    isActive: raw.is_open,
    descriptionRaw: raw.description,
    descriptionSafe: sanitised.safeText,
    injectionFlag: sanitised.flagged,
    injectionReason: sanitised.flagged ? sanitised.reasons.join(" | ") : null,
  };
}

export type DishBuild = {
  row: typeof dishes.$inferInsert;
  // Allergens found in the dish text that the dataset did not declare.
  newlyInferred: Allergen[];
  // Non-Jain ingredients that made us override jain_friendly=true (empty when no override).
  jainOverrideBecause: string[];
};

export function buildDishRow(raw: RawDish, restaurantCuisine: string): DishBuild {
  // The dataset has only the name to scan; a description would be scanned here too.
  const text = raw.name;

  const inferred = inferAllergens(text);
  const newlyInferred = inferred.filter((a) => !raw.allergens.includes(a));

  const nonJain = findNonJainIngredients(text);
  const jainOverrideBecause = raw.jain_friendly ? nonJain : [];

  return {
    row: {
      id: raw.id,
      restaurantId: raw.restaurant_id,
      name: raw.name,
      descriptionSafe: null,
      cuisine: restaurantCuisine,
      vegType: raw.veg_type,
      jainFriendly: raw.jain_friendly && nonJain.length === 0,
      jainFriendlyDeclared: raw.jain_friendly,
      spiceLevel: raw.spice_level,
      allergens: mergeAllergens(raw.allergens, inferred),
      allergensDeclared: mergeAllergens(raw.allergens),
      allergensInferred: inferred,
      price: raw.price,
      prepTimeMin: raw.prep_minutes,
      rating: raw.rating,
    },
    newlyInferred,
    jainOverrideBecause,
  };
}
