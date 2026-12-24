import type { UIMessage } from "ai";
import { z } from "zod";

// The chat's message type, shared by the route and the UI. Metadata carries per-tool-call latency
// (filled in by the agent in the next step), keyed by toolCallId, because tool UI parts have no
// timing field of their own.
export const GenieMetadata = z.object({ toolLatencyMs: z.record(z.string(), z.number()).optional() });
export type GenieMetadata = z.infer<typeof GenieMetadata>;
export type GenieMessage = UIMessage<GenieMetadata>;

/** Tools whose result changes (or shows) the cart or orders: the side panel refetches after each. */
const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "clear_cart", "view_cart", "preview_order", "place_order", "cancel_order"]);

/** Counts finished cart/order tool calls: the count goes up exactly when the panels should refetch. */
export function finishedCartCalls(messages: GenieMessage[]): number {
  let count = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "dynamic-tool" && part.state === "output-available" && CART_TOOLS.has(part.toolName)) count++;
    }
  }
  return count;
}
