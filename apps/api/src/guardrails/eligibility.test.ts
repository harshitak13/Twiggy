import { describe, expect, test } from "vitest";
import { dishViolations, summariseViolations, type DishFacts } from "./eligibility.js";

const vegDish: DishFacts = { vegType: "veg", jainFriendly: false, allergens: [] };
const jainDish: DishFacts = { vegType: "veg", jainFriendly: true, allergens: [] };
const eggDish: DishFacts = { vegType: "egg", jainFriendly: false, allergens: ["egg"] };
const meatDish: DishFacts = { vegType: "nonveg", jainFriendly: false, allergens: [] };

describe("diet rules", () => {
  test("veg: only veg dishes; egg dishes are not veg", () => {
    const rules = { diet: "veg" as const, allergens: [] };
    expect(dishViolations(vegDish, rules)).toEqual([]);
    expect(dishViolations(eggDish, rules)).toEqual(["contains egg (not veg)"]);
    expect(dishViolations(meatDish, rules)).toEqual(["not veg"]);
  });

  test("jain: veg AND jain_friendly", () => {
    const rules = { diet: "jain" as const, allergens: [] };
    expect(dishViolations(jainDish, rules)).toEqual([]);
    expect(dishViolations(vegDish, rules)).toEqual(["not Jain"]);
    expect(dishViolations(meatDish, rules)).toEqual(["not veg", "not Jain"]);
  });

  test("eggetarian: veg or egg, never meat", () => {
    const rules = { diet: "eggetarian" as const, allergens: [] };
    expect(dishViolations(vegDish, rules)).toEqual([]);
    expect(dishViolations(eggDish, rules)).toEqual([]);
    expect(dishViolations(meatDish, rules)).toEqual(["not veg"]);
  });

  test("nonveg: everything", () => {
    const rules = { diet: "nonveg" as const, allergens: [] };
    for (const dish of [vegDish, jainDish, eggDish, meatDish]) expect(dishViolations(dish, rules)).toEqual([]);
  });

  test("vegOnly / jainOnly tighten a looser profile but never loosen", () => {
    expect(dishViolations(meatDish, { diet: "nonveg", allergens: [], vegOnly: true })).toEqual(["not veg"]);
    expect(dishViolations(vegDish, { diet: "nonveg", allergens: [], jainOnly: true })).toEqual(["not Jain"]);
    expect(dishViolations(meatDish, { diet: "veg", allergens: [], vegOnly: false })).toEqual(["not veg"]);
  });
});

describe("allergen rules", () => {
  test("any profile allergen in the dish's (declared + inferred) list excludes it", () => {
    const fishFry: DishFacts = { vegType: "nonveg", jainFriendly: false, allergens: ["fish"] };
    expect(dishViolations(fishFry, { diet: "nonveg", allergens: ["fish", "peanut"] })).toEqual(["contains fish"]);
  });

  test("an egg allergy excludes egg-containing non-veg dishes too", () => {
    const kathiRoll: DishFacts = { vegType: "nonveg", jainFriendly: false, allergens: ["egg", "gluten"] };
    expect(dishViolations(kathiRoll, { diet: "nonveg", allergens: ["egg"] })).toEqual(["contains egg"]);
  });
});

test("summariseViolations counts hidden dishes and reasons", () => {
  expect(summariseViolations([[], ["contains peanut"], ["contains peanut", "not veg"], ["not veg"]])).toBe(
    "3 hidden: 2 contains peanut, 2 not veg",
  );
  expect(summariseViolations([[], []])).toBeNull();
});
