import { describe, expect, it } from "vitest";
import { genieErrorText } from "./agent";

describe("genieErrorText", () => {
  it("says when the model is rate limited, so the user (and the eval) knows waiting helps", () => {
    expect(genieErrorText(new Error("You exceeded your current quota"))).toMatch(/rate limited/);
    expect(genieErrorText(new Error("HTTP 429 Too Many Requests"))).toMatch(/rate limited/);
  });

  it("never repeats other errors' text, which may hold internals", () => {
    expect(genieErrorText(new Error("connect ECONNREFUSED 10.0.0.5:5432 key=abc"))).toBe(
      "Genie's language model failed on this message. Try sending it again.",
    );
  });
});
