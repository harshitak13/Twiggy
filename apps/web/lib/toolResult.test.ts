import { describe, expect, it } from "vitest";
import { guardBadge, readToolResult } from "./toolResult";

// Same shapes as apps/api/src/mcp/result.ts produces.
const ok = { content: [{ type: "text", text: 'Cart: 1 item\n\n{"total":120}' }], structuredContent: { total: 120 } };
const refusal = {
  isError: true,
  content: [
    {
      type: "text",
      text: `Refused (ALLERGEN_CONFLICT): Satay contains peanut\n\n${JSON.stringify({
        code: "ALLERGEN_CONFLICT",
        message: "Satay contains peanut",
        allergens: ["peanut"],
        safe_alternatives: [],
      })}`,
    },
  ],
};

describe("readToolResult", () => {
  it("reads a success from structuredContent", () => {
    expect(readToolResult(ok)).toEqual({ status: "ok", summary: "Cart: 1 item", data: { total: 120 } });
  });

  it("reads a refusal from the text block and names the guard", () => {
    const outcome = readToolResult(refusal);
    expect(outcome.status).toBe("blocked");
    if (outcome.status !== "blocked") return;
    expect(outcome.code).toBe("ALLERGEN_CONFLICT");
    expect(outcome.badge).toBe("Blocked by allergen guard: contains peanut");
  });

  it("does not crash on something that isn't a tool result", () => {
    expect(readToolResult("nonsense").status).toBe("ok");
    expect(readToolResult({ isError: true, content: [{ type: "text", text: "boom" }] })).toMatchObject({ status: "blocked", code: "error" });
  });
});

describe("guardBadge", () => {
  it("names known guards and falls back for unknown codes", () => {
    expect(guardBadge("HIGH_VALUE_ACK_REQUIRED")).toBe("Blocked by high-value guard");
    expect(guardBadge("not_found")).toBe("Refused: not_found");
  });
});
