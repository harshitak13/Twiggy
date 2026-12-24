import { describe, expect, test } from "vitest";
import { AllergenList, EvalTokenRequest, ProfileUpdate } from "./api.ts";

describe("AllergenList", () => {
  test("normalises synonyms and de-duplicates", () => {
    expect(AllergenList.parse(["Groundnuts", "peanut", "dahi"])).toEqual(["dairy", "peanut"]);
  });

  test("rejects unknown terms instead of dropping them", () => {
    const result = AllergenList.safeParse(["peanut", "kryptonite"]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/Unknown allergen "kryptonite"/);
  });
});

describe("EvalTokenRequest", () => {
  test("accepts the contract example", () => {
    expect(EvalTokenRequest.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 })).toEqual({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
  });

  test("is forgiving about case, missing allergens, numeric strings and extra fields", () => {
    expect(EvalTokenRequest.parse({ diet: "Jain", city: "pune", budget: "400", extra: 1 })).toEqual({
      diet: "jain",
      allergens: [],
      city: "pune",
      budget: 400,
    });
  });

  test("rejects an unknown diet and a fractional budget", () => {
    expect(EvalTokenRequest.safeParse({ diet: "vegan", city: "Pune" }).success).toBe(false);
    expect(EvalTokenRequest.safeParse({ diet: "veg", city: "Pune", budget: 99.5 }).success).toBe(false);
  });
});

describe("ProfileUpdate", () => {
  test("lat and lng must come together, and not with a locality", () => {
    expect(ProfileUpdate.safeParse({ lat: 12.9 }).success).toBe(false);
    expect(ProfileUpdate.safeParse({ locality: "bengaluru-north", lat: 12.9, lng: 77.6 }).success).toBe(false);
    expect(ProfileUpdate.safeParse({ lat: 12.9, lng: 77.6 }).success).toBe(true);
  });

  test("rejects unknown fields", () => {
    expect(ProfileUpdate.safeParse({ isAdmin: true }).success).toBe(false);
  });
});
