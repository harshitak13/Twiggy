import { z } from "zod";

// Value sets below are copied from data/raw/twiggy_genie_v1 (see docs/DATASET_NOTES.md).
// Keeping them as closed enums means an unknown value fails validation at the
// boundary instead of silently matching nothing in a filter.

// What the user eats. Comes from the /api/eval/token contract.
export const Diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export type Diet = z.infer<typeof Diet>;

// What a dish is. Comes from dishes.json `veg_type`.
export const VegType = z.enum(["veg", "egg", "nonveg"]);
export type VegType = z.infer<typeof VegType>;

// Every allergen tag that appears in dishes.json.
export const Allergen = z.enum(["gluten", "dairy", "peanut", "tree_nut", "soy", "egg", "shellfish"]);
export type Allergen = z.infer<typeof Allergen>;
