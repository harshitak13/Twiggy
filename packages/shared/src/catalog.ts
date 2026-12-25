import { z } from "zod";

// Filters for restaurant search and menus. Shared by the REST routes and the MCP tools, and
// written in snake_case because LLMs read and write these names directly.
// Every field also accepts strings, because REST query parameters arrive as strings.

// z.coerce.boolean() would turn "false" into true, so booleans are parsed explicitly.
const Bool = z.union([
  z.boolean(),
  z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1"),
]);
const Int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const Spice = Int(0, 5);
// Asking for 50 results is a harmless mistake for an LLM to make, so it's clamped, not rejected.
const Limit = z.coerce.number().int().min(1).transform((n) => Math.min(n, 20));

export const SearchFilters = z.object({
  // Free text: dish, cuisine or restaurant words, plus phrases we understand
  // ("spicy", "under 300", "no peanuts", "in 30 minutes"). See apps/api/src/domain/searchQuery.ts.
  query: z.string().trim().max(200).optional(),
  cuisine: z.string().trim().max(50).optional(),
  veg_only: Bool.optional(),
  max_price: Int(1, 1_000_000).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: Int(1, 600).optional(),
  spice_min: Spice.optional(),
  spice_max: Spice.optional(),
  open_now: Bool.default(true),
  // Capped like every other string: an unknown city is echoed back in the error message.
  city: z.string().trim().min(1).max(60).optional(),
  limit: Limit.default(10),
  offset: Int(0, 10_000).default(0),
});
export type SearchFilters = z.infer<typeof SearchFilters>;

export const MenuFilters = z.object({
  query: z.string().trim().max(200).optional(),
  max_price: Int(1, 1_000_000).optional(),
  spice_min: Spice.optional(),
  spice_max: Spice.optional(),
  // Off by default: dishes the user can't eat are hidden and only counted.
  include_ineligible: Bool.default(false),
});
export type MenuFilters = z.infer<typeof MenuFilters>;
