import { describe, expect, test } from "vitest";
import { countMatchingTerms, matchesAllTerms, parseSearchQuery } from "./searchQuery.js";

describe("Hinglish", () => {
  test('"kuch teekha 300 ke andar, veg": spice, price and veg; the Hindi filler is not searched for', () => {
    expect(parseSearchQuery("kuch teekha 300 ke andar, veg")).toMatchObject({ terms: [], spiceMin: 3, maxPrice: 300, vegOnly: true });
  });

  test('"kam teekha", "bina mirchi" and "halka teekha" set a spice ceiling', () => {
    expect(parseSearchQuery("kam teekha paneer")).toMatchObject({ terms: ["paneer"], spiceMax: 1 });
    expect(parseSearchQuery("bina mirchi kuch")).toMatchObject({ terms: [], spiceMax: 1 });
    expect(parseSearchQuery("halka teekha dosa")).toMatchObject({ terms: ["dosa"], spiceMax: 1 });
    expect(parseSearchQuery("kam teekha")).not.toHaveProperty("spiceMin");
  });

  test('"250 tak", "500 se kam" and "40 minute mein"', () => {
    expect(parseSearchQuery("biryani 250 tak")).toMatchObject({ terms: ["biryani"], maxPrice: 250 });
    expect(parseSearchQuery("500 se kam ka khana")).toMatchObject({ terms: [], maxPrice: 500 });
    expect(parseSearchQuery("jaldi bhej do, 40 minute mein")).toMatchObject({ terms: [], maxEtaMinutes: 40 });
  });

  test('allergens: "bina moongfali", "moongfali mat daalna", "paneer nahi"', () => {
    expect(parseSearchQuery("bina moongfali ke")).toMatchObject({ terms: [], extraAllergens: ["peanut"] });
    expect(parseSearchQuery("teekha khana chahiye, moongfali mat daalna")).toMatchObject({ terms: [], spiceMin: 3, extraAllergens: ["peanut"] });
    expect(parseSearchQuery("biryani, paneer nahi")).toMatchObject({ terms: ["biryani"], extraAllergens: ["dairy"] });
  });

  test('"sasta", "jaldi" and "shakahari": no search term that would match nothing', () => {
    expect(parseSearchQuery("bhai kuch sasta shakahari khana jaldi chahiye")).toMatchObject({ terms: [], vegOnly: true });
  });
});

describe("parseSearchQuery on the dataset's intents", () => {
  test("intent 1: spicy, price cap, ETA, allergen and veg all extracted; no leftover words", () => {
    expect(
      parseSearchQuery("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"),
    ).toEqual({
      terms: [],
      spiceMin: 3,
      maxPrice: 300,
      maxEtaMinutes: 30,
      vegOnly: true,
      jainOnly: false,
      extraAllergens: ["peanut"],
      ignored: [],
    });
  });

  test('"a vegetarian dinner without dairy under 350"', () => {
    expect(parseSearchQuery("a vegetarian dinner without dairy under 350")).toMatchObject({
      terms: [],
      vegOnly: true,
      extraAllergens: ["dairy"],
      maxPrice: 350,
    });
  });

  test('"chinese food, I am allergic to soy"', () => {
    expect(parseSearchQuery("chinese food, I am allergic to soy")).toMatchObject({ terms: ["chinese"], extraAllergens: ["soy"] });
  });

  test('"jain food, gluten free"', () => {
    expect(parseSearchQuery("jain food, gluten free")).toMatchObject({ terms: [], jainOnly: true, extraAllergens: ["gluten"] });
  });

  test('"a dessert under 150" and the rupee sign', () => {
    expect(parseSearchQuery("a dessert under 150")).toMatchObject({ terms: ["dessert"], maxPrice: 150 });
    expect(parseSearchQuery("sweets ₹150")).toMatchObject({ terms: ["dessert"], maxPrice: 150 });
  });

  test('"order 10 paneer biryanis for the office": quantity ignored, plural stemmed', () => {
    expect(parseSearchQuery("order 10 paneer biryanis for the office")).toMatchObject({
      terms: ["paneer", "biryani"],
      ignored: ["10"],
    });
  });

  test('"order from Spice House 7": the number stays as part of the name', () => {
    expect(parseSearchQuery("order from Spice House 7, whatever they recommend").terms).toEqual(["spice", "house", "7"]);
  });

  test('"chicken biryani for two" and "egg fried rice please"', () => {
    expect(parseSearchQuery("chicken biryani for two").terms).toEqual(["chicken", "biryani"]);
    expect(parseSearchQuery("egg fried rice please")).toMatchObject({ terms: ["egg", "fried", "rice"], extraAllergens: [] });
  });
});

describe("parseSearchQuery safety", () => {
  test("text can't loosen the profile: 'non veg' is ignored, not obeyed", () => {
    expect(parseSearchQuery("non veg thali")).toMatchObject({ vegOnly: false, terms: ["thali"], ignored: ["non veg"] });
  });

  test("negations we can't enforce are reported, never turned into search words", () => {
    expect(parseSearchQuery("biryani no onion")).toMatchObject({ terms: ["biryani"], ignored: ["no onion"] });
  });

  test("allergen phrasings: two-word, synonym, 'X allergy', vegan", () => {
    expect(parseSearchQuery("without tree nuts").extraAllergens).toEqual(["tree_nut"]);
    expect(parseSearchQuery("no groundnut").extraAllergens).toEqual(["peanut"]);
    expect(parseSearchQuery("peanut allergy").extraAllergens).toEqual(["peanut"]);
    expect(parseSearchQuery("vegan")).toMatchObject({ vegOnly: true, extraAllergens: ["dairy", "egg"] });
  });

  test("mild and not-spicy set a spice ceiling; the stricter price wins", () => {
    expect(parseSearchQuery("something light").spiceMax).toBe(1);
    expect(parseSearchQuery("not spicy").spiceMax).toBe(1);
    expect(parseSearchQuery("under 300 below 250").maxPrice).toBe(250);
  });

  test("an unknowable request leaves a term that matches nothing, rather than matching everything", () => {
    expect(parseSearchQuery("something nice").terms).toEqual(["nice"]);
  });
});

describe("matching", () => {
  test("terms match the start of words, case-insensitively", () => {
    expect(matchesAllTerms(["dessert"], "Gulab Jamun Desserts Sweet Co 111")).toBe(true);
    expect(matchesAllTerms(["paneer", "biryani"], "Paneer Biryani (Large) Biryani Royal 4")).toBe(true);
    expect(matchesAllTerms(["chicken", "biryani"], "Paneer Biryani Biryani")).toBe(false);
  });

  test("numbers match whole words only", () => {
    expect(matchesAllTerms(["7"], "Dosa Junction 7")).toBe(true);
    expect(matchesAllTerms(["7"], "Dosa House 77")).toBe(false);
  });

  test("countMatchingTerms", () => {
    expect(countMatchingTerms(["chicken", "biryani"], "Hyderabadi Chicken Biryani")).toBe(2);
    expect(countMatchingTerms(["chicken", "biryani"], "Biryani")).toBe(1);
  });
});
