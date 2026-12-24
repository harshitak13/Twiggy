import { describe, expect, it } from "vitest";
import { finishedCartCalls, type GenieMessage } from "./chatMessage";

const toolPart = (toolName: string, state: "input-available" | "output-available"): GenieMessage["parts"][number] =>
  state === "output-available"
    ? { type: "dynamic-tool", toolName, toolCallId: toolName, state, input: {}, output: {} }
    : { type: "dynamic-tool", toolName, toolCallId: toolName, state, input: {} };

describe("finishedCartCalls", () => {
  it("counts only finished cart and order tools", () => {
    const messages: GenieMessage[] = [
      {
        id: "1",
        role: "assistant",
        parts: [
          toolPart("search_restaurants", "output-available"),
          toolPart("add_to_cart", "output-available"),
          toolPart("preview_order", "input-available"),
        ],
      },
    ];
    expect(finishedCartCalls(messages)).toBe(1);
  });
});
