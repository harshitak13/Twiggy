import { z } from "zod";
import { ALLERGENS, type Allergen, mergeAllergens, normaliseAllergen } from "./allergens.js";
import { Diet } from "./diet.js";

// Request bodies of the public HTTP API, shared with apps/web.

// A list of allergens as users type them ("Groundnuts", "nuts", "dahi") becomes canonical keys.
// An unknown term is an error, never dropped: dropping it would silently stop enforcing an allergy.
export const AllergenList = z
  .array(z.string().max(50))
  .max(20)
  .transform((terms, ctx): Allergen[] => {
    const found: Allergen[][] = [];
    for (const term of terms) {
      const keys = normaliseAllergen(term);
      if (keys.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: `Unknown allergen "${term}". Known allergens: ${ALLERGENS.join(", ")}`,
        });
      }
      found.push(keys);
    }
    return mergeAllergens(...found);
  });

// Diet values are matched case-insensitively ("Veg" works); the set itself is fixed by the contract.
const DietInput = z.string().trim().toLowerCase().pipe(Diet);

// Integer rupees (DECISIONS.md D1). Numeric strings like "500" are accepted.
const Rupees = z.coerce.number().int().positive().max(1_000_000);

const Email = z.string().trim().toLowerCase().pipe(z.email());

export const SignupInput = z.object({
  email: Email,
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  name: z.string().trim().min(1).max(100),
});
export type SignupInput = z.infer<typeof SignupInput>;

export const LoginInput = z.object({
  email: Email,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof LoginInput>;

// Every field optional: PUT sends only what changes. Location is either a known locality id
// (GET /api/cities lists them) or raw lat/lng, never both.
export const ProfileUpdate = z
  .object({
    diet: DietInput.optional(),
    allergens: AllergenList.optional(),
    defaultBudget: Rupees.nullable().optional(),
    city: z.string().trim().min(1).optional(),
    addressLine: z.string().trim().max(200).nullable().optional(),
    locality: z.string().trim().min(1).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .refine((p) => (p.lat === undefined) === (p.lng === undefined), {
    message: "Send lat and lng together",
    path: ["lat"],
  })
  .refine((p) => !(p.locality !== undefined && p.lat !== undefined), {
    message: "Send either locality or lat/lng, not both",
    path: ["locality"],
  });
export type ProfileUpdate = z.infer<typeof ProfileUpdate>;

// The judges' contract: POST /api/eval/token. Unknown extra fields are ignored, not rejected,
// so a harness that sends more than we expect still works.
export const EvalTokenRequest = z.object({
  diet: DietInput,
  allergens: AllergenList.default([]),
  city: z.string().trim().min(1),
  budget: Rupees.optional(),
});
export type EvalTokenRequest = z.infer<typeof EvalTokenRequest>;
