import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ErrorCode } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { toolCalls } from "../db/schema.js";
import { HttpError } from "../http/errors.js";

// Turns service results and refusals into MCP tool results, and logs every call.
// Tools never format errors themselves: they throw (via the services), and runTool catches.

// What an LLM should do after each refusal. A Record over ErrorCode, so adding a code to the
// shared enum without writing its next step is a compile error.
const NEXT_STEP: Record<ErrorCode, string> = {
  ALLERGEN_CONFLICT:
    "Do not add this dish. Tell the user it contains their allergen and offer one of safe_alternatives.",
  DIET_CONFLICT: "Do not add this dish. Tell the user it doesn't fit their diet and offer one of safe_alternatives.",
  UNAVAILABLE: "Offer one of safe_alternatives, or search again.",
  RESTAURANT_CLOSED: "Tell the user it's closed now and search_restaurants for an open one (open_now is the default).",
  OUT_OF_DELIVERY_AREA: "Only restaurants in the user's own city deliver to them. Search again without the city argument.",
  CART_RESTAURANT_MISMATCH:
    "Ask the user whether to empty the cart and start again at the new restaurant. Only if they agree, call add_to_cart with replace_cart: true.",
  CART_EMPTY: "Add dishes with add_to_cart first.",
  QUANTITY_LIMIT: "Ask the user for a smaller quantity.",
  CONFIRMATION_REQUIRED:
    "Call preview_order, show the user the summary, and call place_order with its confirmation_id only after they say yes.",
  CONFIRMATION_INVALID: "Call preview_order to get a new confirmation_id, show the user the summary, and ask again.",
  CONFIRMATION_EXPIRED: "Call preview_order again and re-confirm with the user.",
  CONFIRMATION_USED: "This order was already placed. Do not place it again; use track_order.",
  CONFIRMATION_STALE: "The cart changed. Call preview_order again and show the user the new summary.",
  HIGH_VALUE_ACK_REQUIRED:
    "Tell the user the exact total and ask them to confirm that amount. Only if they say yes, call place_order again with acknowledge_high_value: true.",
  OVER_BUDGET_ACK_REQUIRED:
    "Tell the user the total is over their budget and ask whether to go ahead. Only if they say yes, call place_order again with acknowledge_over_budget: true.",
  CANNOT_CANCEL: "Tell the user the order can no longer be cancelled, and share its current status.",
};

// Generic HTTP-level codes (lowercase) that a tool can also return.
const GENERIC_NEXT_STEP: Record<string, string> = {
  not_found: "Check the id: use one returned by search_restaurants, get_menu, view_cart or track_order.",
  unknown_city: "Use one of validCities, or leave city out to search the user's own city.",
};

const nextStepFor = (code: string): string =>
  NEXT_STEP[code as ErrorCode] ?? GENERIC_NEXT_STEP[code] ?? "Read the message, fix the request and retry, or ask the user.";

type Structured = Record<string, unknown>;

// The JSON is in the text block too: many clients hand only text content to the model, and the
// MCP spec says a tool returning structuredContent SHOULD also return it serialised as text.
const textBlock = (summary: string, data: Structured) => ({
  type: "text" as const,
  text: `${summary}\n\n${JSON.stringify(data)}`,
});

function errorResult(error: unknown): { code: string; result: CallToolResult } {
  let body: Structured;
  if (error instanceof HttpError) {
    // details carries safe_alternatives, violations, status, etc.
    body = { code: error.code, message: error.message, ...error.details, next_step: nextStepFor(error.code) };
  } else {
    console.error(error);
    body = { code: "internal", message: "Something went wrong on our side.", next_step: "Try again once; if it fails again, tell the user." };
  }
  const code = String(body.code);
  // The structured error goes in the text block only, never in structuredContent: SDK clients
  // validate structuredContent against the tool's (success) outputSchema even when isError is set,
  // and would throw instead of showing the refusal to the model (EVAL_LOG.md E1).
  return { code, result: { isError: true, content: [textBlock(`Refused (${code}): ${String(body.message)}`, body)] } };
}

export type ToolContext = { db: Db; userId: string };

/**
 * Runs one tool call: the work, the result formatting, and the tool_calls log row.
 * `work` returns the structured result and a one-line summary for humans.
 */
export async function runTool(
  ctx: ToolContext,
  tool: string,
  args: unknown,
  work: () => Promise<{ data: Structured; summary: string }>,
): Promise<CallToolResult> {
  // A duration, not a business time, so it reads the real clock (unlike opening hours or expiry).
  const started = performance.now();
  let code = "ok";
  let result: CallToolResult;
  try {
    const { data, summary } = await work();
    result = { structuredContent: data, content: [textBlock(summary, data)] };
  } catch (error) {
    const failure = errorResult(error);
    code = failure.code;
    result = failure.result;
  }

  try {
    await ctx.db.insert(toolCalls).values({
      userId: ctx.userId,
      tool,
      args: args ?? {},
      resultCode: code,
      durationMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    // Losing a log row must never fail the user's order.
    console.error("tool_calls insert failed", error);
  }
  return result;
}
