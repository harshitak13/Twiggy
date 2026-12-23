import { z } from "zod";

// Canonical allergen keys. The first 7 are the dataset's tags. fish, sesame and mustard
// are not in the dataset, but users do have these allergies, so a profile must be able to
// say so (see docs/DATASET_NOTES.md section 4: Fish Fry has no tag at all).
export const ALLERGENS = [
  "gluten",
  "dairy",
  "peanut",
  "tree_nut",
  "soy",
  "egg",
  "shellfish",
  "fish",
  "sesame",
  "mustard",
] as const;
export const Allergen = z.enum(ALLERGENS);
export type Allergen = z.infer<typeof Allergen>;

// Words that signal an allergen, in English and common Indian terms.
// Used two ways: to understand what a user types ("no groundnut") and to scan dish text
// for allergens the dataset forgot to tag. A word may map to more than one allergen:
// "nuts" means both peanut and tree_nut because users rarely mean only one.
// Lower case, letters and spaces only, so each term can go straight into a regex.
const TERMS: Record<string, readonly Allergen[]> = {
  // peanut
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  moongphali: ["peanut"],
  mungfali: ["peanut"],
  moongfali: ["peanut"],
  // tree nuts
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  kaju: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  badam: ["tree_nut"],
  pistachio: ["tree_nut"],
  pistachios: ["tree_nut"],
  pista: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  akhrot: ["tree_nut"],
  // both kinds of nut
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  // dairy
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  chhena: ["dairy"],
  ghee: ["dairy"],
  khoya: ["dairy"],
  khoa: ["dairy"],
  mawa: ["dairy"],
  malai: ["dairy"],
  rasmalai: ["dairy"],
  curd: ["dairy"],
  dahi: ["dairy"],
  yogurt: ["dairy"],
  yoghurt: ["dairy"],
  raita: ["dairy"],
  lassi: ["dairy"],
  butter: ["dairy"],
  makhani: ["dairy"],
  cream: ["dairy"],
  cheese: ["dairy"],
  kulfi: ["dairy"],
  custard: ["dairy"],
  // gluten
  gluten: ["gluten"],
  wheat: ["gluten"],
  maida: ["gluten"],
  atta: ["gluten"],
  rava: ["gluten"],
  sooji: ["gluten"],
  suji: ["gluten"],
  semolina: ["gluten"],
  barley: ["gluten"],
  bread: ["gluten"],
  naan: ["gluten"],
  roti: ["gluten"],
  paratha: ["gluten"],
  bhatura: ["gluten"],
  bhature: ["gluten"],
  pav: ["gluten"],
  puri: ["gluten"],
  noodles: ["gluten"],
  // soy
  soy: ["soy"],
  soya: ["soy"],
  tofu: ["soy"],
  // egg
  egg: ["egg"],
  eggs: ["egg"],
  anda: ["egg"],
  omelette: ["egg"],
  mayonnaise: ["egg"],
  // shellfish
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  jhinga: ["shellfish"],
  // fish
  fish: ["fish"],
  machli: ["fish"],
  machhi: ["fish"],
  pomfret: ["fish"],
  surmai: ["fish"],
  tuna: ["fish"],
  salmon: ["fish"],
  // sesame
  sesame: ["sesame"],
  til: ["sesame"],
  gingelly: ["sesame"],
  tahini: ["sesame"],
  // mustard
  mustard: ["mustard"],
  sarson: ["mustard"],
};

// Whole-word matching, so "til" does not fire inside "tilapia" and "egg" not inside "eggplant".
const TERM_PATTERNS = Object.entries(TERMS).map(([term, allergens]) => ({
  term,
  allergens,
  pattern: new RegExp(`\\b${term}\\b`, "i"),
}));

// Returns allergens in the fixed ALLERGENS order, so results are stable and easy to compare.
function inCanonicalOrder(found: Set<Allergen>): Allergen[] {
  return ALLERGENS.filter((a) => found.has(a));
}

/**
 * Turns one user-typed allergen ("Groundnuts", "tree-nut", "nuts") into canonical keys.
 * Returns [] when the word is unknown; the caller must treat that as an error, never as
 * "no allergy", or an unrecognised allergy would silently stop being enforced.
 */
export function normaliseAllergen(input: string): Allergen[] {
  const key = input.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  return [...(TERMS[key] ?? [])];
}

/** Finds every allergen whose signal word appears in free text such as a dish name. */
export function inferAllergens(text: string): Allergen[] {
  const found = new Set<Allergen>();
  for (const { allergens, pattern } of TERM_PATTERNS) {
    if (pattern.test(text)) allergens.forEach((a) => found.add(a));
  }
  return inCanonicalOrder(found);
}

/** Union of several allergen lists, in canonical order. */
export function mergeAllergens(...lists: readonly Allergen[][]): Allergen[] {
  return inCanonicalOrder(new Set(lists.flat()));
}
