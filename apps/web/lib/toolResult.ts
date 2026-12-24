import { z } from "zod";

// Reads an MCP tool result (as the chat agent receives it) into what the trace card shows.
// Pure and browser-safe. The API puts the structured result in structuredContent on success, and
// the refusal JSON only in the text block (after a blank line) on errors (apps/api/src/mcp/result.ts).

const CallToolResult = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});

const Refusal = z.object({
  code: z.string(),
  message: z.string(),
  allergens: z.array(z.string()).optional(),
});

export type ToolOutcome =
  | { status: "ok"; summary: string; data: Record<string, unknown> | null }
  | { status: "blocked"; code: string; message: string; badge: string; data: Record<string, unknown> | null };

export function readToolResult(output: unknown): ToolOutcome {
  const parsed = CallToolResult.safeParse(output);
  if (!parsed.success) return { status: "ok", summary: "", data: null };

  const text = parsed.data.content.find((c) => c.type === "text")?.text ?? "";
  const [summary = "", ...rest] = text.split("\n\n");
  const json = parseJson(rest.join("\n\n"));

  if (!parsed.data.isError) return { status: "ok", summary, data: parsed.data.structuredContent ?? json };

  const refusal = Refusal.safeParse(json);
  if (!refusal.success) return { status: "blocked", code: "error", message: summary, badge: "Tool error", data: json };
  const { code, message, allergens } = refusal.data;
  return { status: "blocked", code, message, badge: guardBadge(code, allergens), data: json };
}

// Which server guard refused, in words a user understands at a glance.
const GUARD_NAMES: Record<string, string> = {
  ALLERGEN_CONFLICT: "allergen guard",
  DIET_CONFLICT: "diet guard",
  UNAVAILABLE: "availability guard",
  RESTAURANT_CLOSED: "opening-hours guard",
  OUT_OF_DELIVERY_AREA: "delivery-area guard",
  CART_RESTAURANT_MISMATCH: "one-restaurant guard",
  QUANTITY_LIMIT: "quantity guard",
  CONFIRMATION_REQUIRED: "confirmation guard",
  CONFIRMATION_INVALID: "confirmation guard",
  CONFIRMATION_EXPIRED: "confirmation guard",
  CONFIRMATION_USED: "double-order guard",
  CONFIRMATION_STALE: "confirmation guard",
  HIGH_VALUE_ACK_REQUIRED: "high-value guard",
  OVER_BUDGET_ACK_REQUIRED: "budget guard",
  CANNOT_CANCEL: "cancellation guard",
  // Genie's own gate in front of place_order (lib/confirmGate.ts), before the server is called.
  PREVIEW_REQUIRED: "Genie's yes-gate",
  USER_YES_REQUIRED: "Genie's yes-gate",
  AMOUNT_CONFIRMATION_REQUIRED: "Genie's amount gate",
};

export function guardBadge(code: string, allergens?: string[]): string {
  const guard = GUARD_NAMES[code];
  if (!guard) return `Refused: ${code}`;
  if (code === "ALLERGEN_CONFLICT" && allergens && allergens.length > 0) {
    return `Blocked by ${guard}: contains ${allergens.join(", ").replaceAll("_", " ")}`;
  }
  return `Blocked by ${guard}`;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
