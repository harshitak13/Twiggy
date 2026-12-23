import { z } from "zod";

// Cart, checkout and order inputs, plus the error codes those flows can return.
// snake_case because the MCP tools expose these names to LLMs directly.

// Every refusal the cart, checkout and order services can give. A client (or a judge's LLM)
// branches on the code; the message explains it in words.
export const ERROR_CODES = [
  // The dish or cart breaks the user's profile or can't be ordered right now.
  "ALLERGEN_CONFLICT",
  "DIET_CONFLICT",
  "UNAVAILABLE",
  "RESTAURANT_CLOSED",
  "OUT_OF_DELIVERY_AREA",
  // Cart shape.
  "CART_RESTAURANT_MISMATCH",
  "CART_EMPTY",
  "QUANTITY_LIMIT",
  // The preview -> place handshake.
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_USED",
  "CONFIRMATION_STALE",
  "HIGH_VALUE_ACK_REQUIRED",
  "OVER_BUDGET_ACK_REQUIRED",
  // Orders.
  "CANNOT_CANCEL",
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

// The same boolean parser as catalog.ts: LLMs sometimes send "true" as a string.
const Bool = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((v) => v === "true"),
]);

// Dataset ids, unchanged (D0001). Validated as a shape so a typo is a clear 400, not a 404.
const DishId = z.string().trim().regex(/^D\d{4}$/, "dish_id looks like D0001");

// One line of an order. 50 covers a large office order; more is almost certainly a mistake.
export const MAX_QTY_PER_ITEM = 50;
const Qty = z.coerce.number().int().min(1).max(MAX_QTY_PER_ITEM);

export const AddToCartInput = z.strictObject({
  dish_id: DishId,
  // Added to what is already in the cart for this dish.
  qty: Qty.default(1),
  notes: z.string().trim().max(200).optional(),
  // Needed to start a cart at a different restaurant, which empties the current one.
  replace_cart: Bool.default(false),
});
export type AddToCartInput = z.infer<typeof AddToCartInput>;

export const UpdateCartItemInput = z.strictObject({
  // The new quantity for the line; 0 removes it.
  qty: z.coerce.number().int().min(0).max(MAX_QTY_PER_ITEM),
});
export type UpdateCartItemInput = z.infer<typeof UpdateCartItemInput>;

export const PlaceOrderInput = z.strictObject({
  // Optional in the schema on purpose: a missing id is answered with CONFIRMATION_REQUIRED and
  // "call preview_order first", which tells a careless caller what to do next.
  confirmation_id: z.string().trim().max(200).optional(),
  // Only valid after the user has explicitly agreed to a total above ₹2000.
  acknowledge_high_value: Bool.default(false),
  // Only valid after the user has explicitly agreed to go over their own budget.
  acknowledge_over_budget: Bool.default(false),
});
export type PlaceOrderInput = z.infer<typeof PlaceOrderInput>;

export const CancelOrderInput = z.strictObject({
  reason: z.string().trim().max(200).optional(),
});
export type CancelOrderInput = z.infer<typeof CancelOrderInput>;
