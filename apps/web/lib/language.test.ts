import { describe, expect, it } from "vitest";
import { languageRule, replyLanguage } from "./language";
import { mealAt, mealTimeHint } from "./mealTime";

describe("replyLanguage", () => {
  it.each(["kuch teekha 300 ke andar", "haan kar do", "bhai jaldi bhejo", "Paneer tikka chahiye", "haanji"])("%s is Hinglish", (text) => {
    expect(replyLanguage(text)).toBe("hinglish");
  });
  it.each(["something spicy under 300", "yes", "I want paneer tikka", "hi, do you have dosa? main course please", "make it two"])(
    "%s is English",
    (text) => {
      expect(replyLanguage(text)).toBe("english");
    },
  );
  it("Devanagari is Hindi", () => {
    expect(replyLanguage("कुछ तीखा चाहिए")).toBe("hindi");
  });
  it("each language gets its own instruction", () => {
    expect(languageRule("hinglish")).toMatch(/Hinglish/);
    expect(languageRule("english")).toMatch(/no Hindi words/);
  });
});

describe("mealAt (IST)", () => {
  // Times are written with +05:30, so these read as IST clock times.
  it.each([
    ["2026-12-25T08:00:00+05:30", "breakfast"],
    ["2026-12-25T13:00:00+05:30", "lunch"],
    ["2026-12-25T17:00:00+05:30", "evening snacks"],
    ["2026-12-25T20:30:00+05:30", "dinner"],
    ["2026-12-25T23:30:00+05:30", "late night"],
    ["2026-12-25T02:00:00+05:30", "late night"],
  ])("%s is %s", (iso, meal) => {
    expect(mealAt(new Date(iso))).toBe(meal);
  });
  it("the hint names the IST clock time, whatever the server's time zone", () => {
    expect(mealTimeHint(new Date("2026-12-25T03:00:00Z"))).toMatch(/^It is 08:30 IST, breakfast time/);
  });
});
