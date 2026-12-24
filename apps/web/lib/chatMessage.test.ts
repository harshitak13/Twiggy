import { describe, expect, it } from "vitest";
import { finishedCartCalls, latestPlacedOrderId, type GenieMessage } from "./chatMessage";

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

describe("latestPlacedOrderId", () => {
  const placed = (orderId: string, isError = false): GenieMessage["parts"][number] => ({
    type: "dynamic-tool",
    toolName: "place_order",
    toolCallId: orderId,
    state: "output-available",
    input: {},
    output: isError
      ? { isError: true, content: [{ type: "text", text: 'Refused (USER_YES_REQUIRED): no\n\n{"code":"USER_YES_REQUIRED","message":"no"}' }] }
      : { structuredContent: { order_id: orderId }, content: [{ type: "text", text: "Order placed" }] },
  });

  it("is the newest successful place_order, ignoring refusals", () => {
    const messages: GenieMessage[] = [
      { id: "1", role: "assistant", parts: [placed("first")] },
      { id: "2", role: "assistant", parts: [placed("second"), placed("refused", true)] },
    ];
    expect(latestPlacedOrderId(messages)).toBe("second");
  });

  it("is null before any order", () => {
    expect(latestPlacedOrderId([{ id: "1", role: "assistant", parts: [toolPart("place_order", "input-available")] }])).toBeNull();
  });
});
