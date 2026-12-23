import { z } from "zod";

// Value sets below come from the eval-token contract and data/raw/twiggy_genie_v1
// (see docs/DATASET_NOTES.md). They are exported as tuples too, because Postgres enums
// in the Drizzle schema are built from the same lists: one source of truth.
// Closed enums mean an unknown value fails validation at the boundary instead of
// silently matching nothing in a filter.

// What the user eats. Comes from the /api/eval/token contract.
export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const Diet = z.enum(DIETS);
export type Diet = z.infer<typeof Diet>;

// What a dish is. Comes from dishes.json `veg_type`.
export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export const VegType = z.enum(VEG_TYPES);
export type VegType = z.infer<typeof VegType>;

export { ALLERGENS, Allergen, normaliseAllergen, inferAllergens, mergeAllergens } from "./allergens.js";
