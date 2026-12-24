import { describe, expect, test } from "vitest";
import { inferAllergens, mergeAllergens, normaliseAllergen } from "./allergens.ts";

describe("normaliseAllergen", () => {
  test("maps English, Indian and differently-written terms to canonical keys", () => {
    expect(normaliseAllergen("peanut")).toEqual(["peanut"]);
    expect(normaliseAllergen(" Groundnuts ")).toEqual(["peanut"]);
    expect(normaliseAllergen("moongphali")).toEqual(["peanut"]);
    expect(normaliseAllergen("tree-nut")).toEqual(["tree_nut"]);
    expect(normaliseAllergen("tree_nut")).toEqual(["tree_nut"]);
    expect(normaliseAllergen("Kaju")).toEqual(["tree_nut"]);
    expect(normaliseAllergen("dahi")).toEqual(["dairy"]);
    expect(normaliseAllergen("maida")).toEqual(["gluten"]);
    expect(normaliseAllergen("til")).toEqual(["sesame"]);
  });

  test('"nuts" covers both peanut and tree nut', () => {
    expect(normaliseAllergen("nuts")).toEqual(["peanut", "tree_nut"]);
  });

  test("unknown words return an empty list so callers can reject them", () => {
    expect(normaliseAllergen("kryptonite")).toEqual([]);
    expect(normaliseAllergen("")).toEqual([]);
  });
});

describe("inferAllergens", () => {
  test("finds allergens the dataset forgot to tag", () => {
    expect(inferAllergens("Fish Fry (Large)")).toEqual(["fish"]);
    expect(inferAllergens("Bhel Puri (Combo)")).toEqual(["gluten"]);
  });

  test("finds several allergens in one name, in canonical order", () => {
    expect(inferAllergens("Paneer Butter Masala")).toEqual(["dairy"]);
    expect(inferAllergens("Egg Fried Rice")).toEqual(["egg"]);
    expect(inferAllergens("Peanut Chikki with ghee")).toEqual(["dairy", "peanut"]);
  });

  test("matches whole words only", () => {
    expect(inferAllergens("Tilapia")).toEqual([]);
    expect(inferAllergens("Eggplant curry")).toEqual([]);
    expect(inferAllergens("Coconut rice")).toEqual([]);
  });

  test("returns nothing for dishes with no signal words", () => {
    expect(inferAllergens("Idli Sambar")).toEqual([]);
    expect(inferAllergens("Rogan Josh")).toEqual([]);
  });
});

test("mergeAllergens de-duplicates and orders", () => {
  expect(mergeAllergens(["soy", "gluten"], ["gluten", "fish"])).toEqual(["gluten", "soy", "fish"]);
});
