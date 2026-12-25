import { describe, expect, it } from "vitest";
import type { GenieMessage } from "./chatMessage";
import { speakable } from "./speech";

describe("speakable", () => {
  it("reads the reply's text, skips the tool trace, and drops markdown", () => {
    const message = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "Found it: **Paneer Tikka**, ₹280." },
        { type: "dynamic-tool", toolName: "preview_order", toolCallId: "t1", state: "output-available", input: {}, output: { secret: "conf-123" } },
        { type: "text", text: "Order kar doon? See https://twiggy.example/x" },
      ],
    } as GenieMessage;
    expect(speakable(message)).toBe("Found it: Paneer Tikka, ₹280. Order kar doon? See");
  });

  it("a reply with only tool calls says nothing", () => {
    const message = {
      id: "a2",
      role: "assistant",
      parts: [{ type: "dynamic-tool", toolName: "view_cart", toolCallId: "t2", state: "output-available", input: {}, output: {} }],
    } as GenieMessage;
    expect(speakable(message)).toBe("");
  });
});
