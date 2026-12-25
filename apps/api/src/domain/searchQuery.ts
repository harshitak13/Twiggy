import { type Allergen, mergeAllergens, normaliseAllergen } from "@twiggy/shared";

// Turns free text into search filters. LLMs (ours and the judges') often pass the user's words
// straight through as `query`, e.g. "something spicy under 300, no peanuts, in 30 minutes".
// We pull out the parts we understand and treat what's left as words to match against dish
// names, cuisines and restaurant names.
//
// Everything extracted can only make a search STRICTER (higher spice floor, lower price cap,
// more allergens, veg-only). Nothing in the text can loosen the user's profile: "non veg"
// from a veg user is ignored, not obeyed.

export type ParsedQuery = {
  terms: string[];
  spiceMin?: number;
  spiceMax?: number;
  maxPrice?: number;
  maxEtaMinutes?: number;
  vegOnly: boolean;
  jainOnly: boolean;
  extraAllergens: Allergen[];
  // Words we saw but can't act on, e.g. "no onion" (no such data) or a quantity like "2".
  // Returned to the caller so nothing disappears silently.
  ignored: string[];
};

const SPICY = new Set(["spicy", "hot", "fiery", "teekha", "tikha", "mirchi", "mirch"]);
const MILD = new Set(["mild", "light", "bland", "plain"]);
// "less spicy", and in Hinglish "kam teekha", "halka teekha" (lightly spicy).
const LESS = new Set(["not", "less", "non", "kam", "halka"]);
const NEGATORS = new Set(["no", "without", "avoid", "excluding", "except", "minus", "bina"]);
// Hindi puts the "no" after the word: "moongfali mat daalna", "paneer nahi", "teekha nahi".
const AFTER_NEGATORS = new Set(["nahi", "nahin", "mat"]);
const VEG = new Set(["veg", "vegetarian", "veggie", "shakahari"]);
const CAN_NOT_LOOSEN = new Set(["nonveg", "non"]);

// Words that carry no searchable meaning in this catalogue (no meal-time or group-size data).
const STOP_WORDS = new Set(
  (
    "a an the some something anything whatever me i im am is are be it that this which what whats my our we you " +
    "they them their recommend recommended recommendation recommendations suggest suggestion suggestions " +
    "want wanna need get order please pls food foods for to of with and or in at on from near by can could " +
    "would like love give show find have eat dish dishes meal meals restaurant restaurants place places " +
    "option options any good best today now tonight lunch dinner breakfast snack snacks brunch " +
    "one two three four five six people person persons office home party team family kids friends " +
    "very extra really super quick fast deliver delivery delivered arrive arrives arriving " +
    "allergic allergy allergies intolerant also just bit little more less not only pure " +
    // Hinglish filler, and "sasta" / "jaldi" (cheap / quick): there's no number in them to filter by,
    // and as search terms they would match no dish at all.
    "kuch koi khana khaana chahiye chahie chaiye bhai bhaiya yaar ke ki ka se mein mai andar tak mujhe hume humein " +
    "liye aur wala wale wali sasta saste sasti cheap cheapest affordable jaldi abhi bhej bhejo do dena de dijiye " +
    "karo kar accha acha bas ek mil jayega jaye sa si hai hain chalega daalna dalna kam halka nahi nahin mat"
  ).split(/\s+/),
);

// Everyday words for a cuisine, mapped to a word that appears in our cuisine names.
const SYNONYMS: Record<string, string> = { sweet: "dessert", sweets: "dessert", mithai: "dessert" };

// "biryanis" -> "biryani", "dosas" -> "dosa". Matching is by word prefix, so this is enough.
function stem(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

const minOf = (current: number | undefined, value: number) => (current === undefined ? value : Math.min(current, value));

export function parseSearchQuery(query: string): ParsedQuery {
  const result: ParsedQuery = { terms: [], vegOnly: false, jainOnly: false, extraAllergens: [], ignored: [] };
  const allergens: Allergen[][] = [];
  let text = query.toLowerCase();

  // Time first, so "within 30 minutes" isn't read as a price of ₹30.
  text = text.replace(/(\d{1,3})\s*(?:mins?|minutes?)\b/g, (_m, n: string) => {
    result.maxEtaMinutes = minOf(result.maxEtaMinutes, Number(n));
    return " ";
  });
  text = text.replace(
    /(?:under|below|less than|upto|up to|within|max(?:imum)?|budget(?: of)?|<=?)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})\b|(?:rs\.?|inr|₹)\s*(\d{2,6})\b/g,
    (_m, a: string | undefined, b: string | undefined) => {
      result.maxPrice = minOf(result.maxPrice, Number(a ?? b));
      return " ";
    },
  );

  // Hinglish puts the limit after the number: "300 ke andar", "250 tak", "500 se kam".
  text = text.replace(/(?:rs\.?|₹)?\s*(\d{2,6})\s*(?:rs\.?|rupees?|rupaye)?\s*(?:ke andar|ke neeche|tak|se kam)\b/g, (_m, n: string) => {
    result.maxPrice = minOf(result.maxPrice, Number(n));
    return " ";
  });

  const tokens = text.split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const next = tokens[i + 1];
    const afterNext = tokens[i + 2];

    // "no peanuts", "without tree nuts", "no onion" (the last one we can't enforce).
    if (NEGATORS.has(token) && next !== undefined) {
      const twoWords = afterNext !== undefined ? normaliseAllergen(`${next} ${afterNext}`) : [];
      const oneWord = normaliseAllergen(next);
      if (twoWords.length > 0) {
        allergens.push(twoWords);
        i += 2;
      } else if (oneWord.length > 0) {
        allergens.push(oneWord);
        i += 1;
      } else if (SPICY.has(next)) {
        result.spiceMax = minOf(result.spiceMax, 1);
        i += 1;
      } else {
        result.ignored.push(`${token} ${next}`);
        i += 1;
      }
      continue;
    }
    // "moongfali mat daalna", "paneer nahi", "teekha nahi"
    if (next !== undefined && AFTER_NEGATORS.has(next) && (normaliseAllergen(token).length > 0 || SPICY.has(token))) {
      if (SPICY.has(token)) result.spiceMax = minOf(result.spiceMax, 1);
      else allergens.push(normaliseAllergen(token));
      i += 1;
      continue;
    }
    // "allergic to soy"
    if (token === "allergic" && next === "to" && afterNext !== undefined && normaliseAllergen(afterNext).length > 0) {
      allergens.push(normaliseAllergen(afterNext));
      i += 2;
      continue;
    }
    // "peanut allergy", "gluten free", "dairy-free"
    if (next !== undefined && ["allergy", "allergies", "free", "allergic"].includes(next) && normaliseAllergen(token).length > 0) {
      allergens.push(normaliseAllergen(token));
      i += 1;
      continue;
    }
    // "not spicy", "less spicy", "non spicy", "kam teekha"
    if (LESS.has(token) && next !== undefined && SPICY.has(next)) {
      result.spiceMax = minOf(result.spiceMax, 1);
      i += 1;
      continue;
    }
    // "non veg" / "nonveg" would loosen a veg profile, so it's ignored.
    if (CAN_NOT_LOOSEN.has(token)) {
      if (token === "non" && next !== undefined && VEG.has(next)) i += 1;
      result.ignored.push(token === "non" ? "non veg" : token);
      continue;
    }
    if (SPICY.has(token)) {
      result.spiceMin = Math.max(result.spiceMin ?? 0, 3);
      continue;
    }
    if (MILD.has(token)) {
      result.spiceMax = minOf(result.spiceMax, 1);
      continue;
    }
    if (VEG.has(token)) {
      result.vegOnly = true;
      continue;
    }
    if (token === "jain") {
      result.jainOnly = true;
      continue;
    }
    if (token === "vegan") {
      // No vegan flag in the data; the closest safe reading is veg with no dairy and no egg.
      result.vegOnly = true;
      allergens.push(["dairy", "egg"]);
      continue;
    }
    if (STOP_WORDS.has(token)) continue;

    // A number is part of a name only right after a name word ("Spice House 7"). Elsewhere it's
    // a quantity ("10 paneer biryanis", "for 2"), which search can't use.
    if (/^\d+$/.test(token)) {
      const previous = tokens[i - 1];
      if (previous !== undefined && result.terms.length > 0 && !STOP_WORDS.has(previous)) result.terms.push(token);
      else result.ignored.push(token);
      continue;
    }

    const term = SYNONYMS[token] ?? stem(token);
    if (!result.terms.includes(term)) result.terms.push(term);
  }

  result.extraAllergens = mergeAllergens(...allergens);
  return result;
}

/**
 * True when every term appears in the text, each as the start of a word ("dessert" matches
 * "Desserts", "biryani" matches "Biryani"). Numbers must match a whole word, so "7" finds
 * "Dosa Junction 7" but not "Dosa House 77".
 */
export function matchesAllTerms(terms: string[], text: string): boolean {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return terms.every((term) =>
    /^\d+$/.test(term) ? words.includes(term) : words.some((word) => word.startsWith(term)),
  );
}

/** How many terms appear in the text: used to rank dish-name matches above cuisine-only ones. */
export function countMatchingTerms(terms: string[], text: string): number {
  return terms.filter((term) => matchesAllTerms([term], text)).length;
}
