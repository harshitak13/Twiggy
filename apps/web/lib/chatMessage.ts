import { UsualsOutput } from "@twiggy/shared";
import type { UIMessage } from "ai";
import { z } from "zod";
import { readToolResult } from "./toolResult";

// The chat's message type, shared by the route, the agent and the UI. Metadata carries the
// ask-vs-act decision of the turn, per-tool-call latency (keyed by toolCallId), because tool UI
// parts have no timing field of their own, and the usual Genie offered, so the next turn can add
// exactly what the user said yes to.
const Decision = z.object({
  action: z.enum(["act", "ask"]),
  reason: z.string(),
  // This "ask" is the offer of the user's usual order (get_usuals), not a clarifying question.
  offersUsual: z.boolean().optional(),
});
export type Decision = z.infer<typeof Decision>;
export const decisionLabel = (d: Decision) => `Decision: ${d.action} — ${d.reason}`;

export const GenieMetadata = z.object({
  decision: Decision.optional(),
  toolLatencyMs: z.record(z.string(), z.number()).optional(),
  offeredUsual: UsualsOutput.shape.suggestion.optional(),
});
export type GenieMetadata = z.infer<typeof GenieMetadata>;
export type GenieMessage = UIMessage<GenieMetadata>;

/** Tools whose result changes (or shows) the cart or orders: the side panel refetches after each. */
const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "view_cart", "preview_order", "place_order", "cancel_order"]);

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

/** The id of the newest order placed in this chat, or null: the chat subscribes to its live status. */
export function latestPlacedOrderId(messages: GenieMessage[]): string | null {
  let orderId: string | null = null;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool" || part.toolName !== "place_order" || part.state !== "output-available") continue;
      const outcome = readToolResult(part.output);
      const id = outcome.status === "ok" ? outcome.data?.order_id : undefined;
      if (typeof id === "string") orderId = id;
    }
  }
  return orderId;
}
