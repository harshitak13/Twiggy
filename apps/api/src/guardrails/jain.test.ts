import { expect, test } from "vitest";
import { findNonJainIngredients } from "./jain.js";

test("finds onion, garlic and root vegetables in English and Hindi", () => {
  expect(findNonJainIngredients("Aloo Paratha (Large)")).toEqual(["aloo"]);
  expect(findNonJainIngredients("Garlic Naan")).toEqual(["garlic"]);
  expect(findNonJainIngredients("Pyaaz Kachori with adrak chai")).toEqual(["pyaaz", "adrak"]);
  expect(findNonJainIngredients("Batata Vada")).toEqual(["batata"]);
});

test("ignores dishes with no forbidden ingredient in their text", () => {
  expect(findNonJainIngredients("Paneer Butter Masala")).toEqual([]);
  expect(findNonJainIngredients("Jeera Rice")).toEqual([]);
});

test("matches whole words only", () => {
  // "alu" (potato) must not fire inside "Kalua".
  expect(findNonJainIngredients("Kalua Pork")).toEqual([]);
});
