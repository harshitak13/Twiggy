import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// The confirmation id that preview_order hands out and place_order demands (DECISIONS.md D18).
//
//   confirmation_id = "<row uuid>.<HMAC-SHA256(secret, userId|rowId|cartHash|total|expiresAt)>"
//
// The row (in the confirmations table) says what was confirmed; the signature proves we issued
// this id, for this user, for exactly that cart, total and expiry. A guessed, copied or edited
// id fails the signature check before anything else is looked at.

export const CONFIRMATION_TTL_MS = 5 * 60_000;

/**
 * Fingerprint of what's in the cart: restaurant plus sorted (dish, qty) pairs. Any change to
 * dishes or quantities changes it; the order the dishes were added in doesn't.
 */
export function cartHash(restaurantId: string, lines: ReadonlyArray<{ dishId: string; qty: number }>): string {
  const pairs = [...lines]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((line) => `${line.dishId}:${line.qty}`)
    .join(",");
  return createHash("sha256").update(`${restaurantId}|${pairs}`).digest("hex");
}

export type SignedFields = { userId: string; rowId: string; cartHash: string; total: number; expiresAt: Date };

function sign(secret: string, fields: SignedFields): string {
  const message = [fields.userId, fields.rowId, fields.cartHash, fields.total, fields.expiresAt.toISOString()].join("|");
  return createHmac("sha256", secret).update(message).digest("base64url");
}

export function makeConfirmationId(secret: string, fields: SignedFields): string {
  return `${fields.rowId}.${sign(secret, fields)}`;
}

// A lowercase UUID, a dot, and 43 base64url characters (a 32-byte HMAC).
const ID_SHAPE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

/** Splits an id into its row id and signature, or null if it isn't even shaped like one. */
export function parseConfirmationId(id: string): { rowId: string; signature: string } | null {
  const match = ID_SHAPE.exec(id);
  if (!match) return null;
  return { rowId: match[1]!, signature: match[2]! };
}

/** Recomputes the signature from the stored row and compares in constant time. */
export function signatureMatches(secret: string, fields: SignedFields, presented: string): boolean {
  const expected = Buffer.from(sign(secret, fields));
  const given = Buffer.from(presented);
  // timingSafeEqual throws on different lengths; the length itself is public (always 43).
  return expected.length === given.length && timingSafeEqual(expected, given);
}
