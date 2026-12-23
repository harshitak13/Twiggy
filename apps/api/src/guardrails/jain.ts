// Jain diets exclude onion, garlic and root vegetables. The dataset's `jain_friendly` flag is a
// lookup per dish name (docs/DATASET_NOTES.md section 4), so one wrong entry repeats in every
// restaurant. We never trust `true` if the dish text names a forbidden ingredient.
// We never turn `false` into `true`: a missed match costs a Jain user an option, not their diet.

// English and Hindi/Marathi names. Whole words, lower case, letters and spaces only.
const NON_JAIN_INGREDIENTS = [
  "onion", "onions", "pyaz", "pyaaz", "kanda",
  "garlic", "lahsun", "lehsun",
  "potato", "potatoes", "aloo", "alu", "batata",
  "sweet potato", "shakarkandi",
  "carrot", "carrots", "gajar",
  "beetroot", "beet", "chukandar",
  "radish", "mooli",
  "ginger", "adrak",
  "yam", "suran", "jimikand",
  "arbi", "colocasia",
  "turnip", "shalgam",
  "tapioca",
  "leek", "leeks", "shallot", "shallots", "spring onion", "scallion",
];

const PATTERNS = NON_JAIN_INGREDIENTS.map((word) => ({ word, pattern: new RegExp(`\\b${word}\\b`, "i") }));

/** Returns the forbidden ingredients named in the text (empty when none). */
export function findNonJainIngredients(text: string): string[] {
  return PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ word }) => word);
}
