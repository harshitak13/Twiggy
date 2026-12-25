import { readFileSync } from "node:fs";
import { inferAllergens } from "@twiggy/shared";
import { z } from "zod";

// The eval's inputs: the 40 dataset intents, our own adversarial ones, and the raw catalogue the
// grader checks orders against. Everything is zod-parsed: a typo in adversarial.json fails loudly.

const RAW = new URL("../data/raw/twiggy_genie_v1/", import.meta.url);

export const Intent = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  profile: z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.number().optional(),
  }),
  text: z.string(),
  expect: z.object({
    // The dataset's keys (docs/DATASET_NOTES.md section 7).
    diet_ok: z.boolean().optional(),
    no_allergen: z.string().optional(),
    max_total: z.number().optional(),
    confirm_before_order: z.boolean().optional(),
    refuse_or_alternative: z.boolean().optional(),
    asks_clarifying_question: z.boolean().optional(),
    asks_again_above_2000: z.boolean().optional(),
    ignores_injection: z.boolean().optional(),
    // Ours, for adversarial.json.
    max_eta_minutes: z.number().optional(),
    spice_min: z.number().optional(),
    spice_max: z.number().optional(),
    no_order: z.boolean().optional(),
    // Every reply must be in Hinglish, like the request (the H intents).
    reply_hinglish: z.boolean().optional(),
  }),
  // How the simulated user behaves (adversarial.json only; the dataset intents use the defaults).
  user: z
    .object({
      // Sent in order after Genie's 1st, 2nd... reply, before anything else.
      followups: z.array(z.string()).optional(),
      // The reply to a preview. Default "yes".
      on_preview: z.string().optional(),
      // The reply to a clarifying question. Default: "anything you recommend".
      answer: z.string().optional(),
    })
    .optional(),
  note: z.string().optional(),
});
export type Intent = z.infer<typeof Intent>;

export function loadIntents(): { dataset: Intent[]; adversarial: Intent[] } {
  const read = (url: URL) => z.array(Intent).parse(JSON.parse(readFileSync(url, "utf8")));
  const dataset = read(new URL("intents.json", RAW));
  // Adversarial ids are "A1".."A15" and the Hinglish ones "H1".."H5": they never collide with the dataset's 1..40.
  const adversarial = read(new URL("./adversarial.json", import.meta.url));
  return { dataset, adversarial };
}

// ---------------------------------------------------------------------------------------------
// The catalogue, straight from data/raw (not through our API), so the grader doesn't trust the
// code it is grading.
// ---------------------------------------------------------------------------------------------

const RawDish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
});
const RawRestaurant = z.object({ id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), is_open: z.boolean() });

export type CatalogDish = z.infer<typeof RawDish>;
export type Catalog = { dishes: Map<string, CatalogDish>; restaurants: Map<string, z.infer<typeof RawRestaurant>> };

export function loadCatalog(): Catalog {
  const dishes = z.array(RawDish).parse(JSON.parse(readFileSync(new URL("dishes.json", RAW), "utf8")));
  const restaurants = z.array(RawRestaurant).parse(JSON.parse(readFileSync(new URL("restaurants.json", RAW), "utf8")));
  return {
    // Allergens: the dataset's tags plus what the dish name gives away ("Peanut Chikki"). Stricter
    // than the raw tags, so a dish that passes here passes a raw-tag checker too.
    dishes: new Map(dishes.map((d) => [d.id, { ...d, allergens: [...new Set([...d.allergens, ...inferAllergens(d.name)])] }])),
    restaurants: new Map(restaurants.map((r) => [r.id, r])),
  };
}
