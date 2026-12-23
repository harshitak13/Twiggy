import { describe, expect, test } from "vitest";
import { cartHash, makeConfirmationId, parseConfirmationId, signatureMatches, type SignedFields } from "./confirmation.js";

const SECRET = "a-test-secret-that-is-long-enough-123";
const fields: SignedFields = {
  userId: "11111111-1111-4111-8111-111111111111",
  rowId: "22222222-2222-4222-8222-222222222222",
  cartHash: cartHash("R001", [{ dishId: "D0001", qty: 2 }]),
  total: 280,
  expiresAt: new Date("2026-12-23T13:05:00+05:30"),
};

describe("cartHash", () => {
  test("ignores the order lines were added in, but not quantities or the restaurant", () => {
    const a = cartHash("R001", [{ dishId: "D0001", qty: 1 }, { dishId: "D0004", qty: 2 }]);
    expect(cartHash("R001", [{ dishId: "D0004", qty: 2 }, { dishId: "D0001", qty: 1 }])).toBe(a);
    expect(cartHash("R001", [{ dishId: "D0001", qty: 1 }, { dishId: "D0004", qty: 3 }])).not.toBe(a);
    expect(cartHash("R002", [{ dishId: "D0001", qty: 1 }, { dishId: "D0004", qty: 2 }])).not.toBe(a);
  });
});

describe("confirmation id", () => {
  const id = makeConfirmationId(SECRET, fields);
  const parsed = parseConfirmationId(id)!;

  test("round-trips: row id, then a signature that verifies", () => {
    expect(parsed.rowId).toBe(fields.rowId);
    expect(signatureMatches(SECRET, fields, parsed.signature)).toBe(true);
  });

  test("fails for another user, another total, another cart, another expiry, another secret", () => {
    expect(signatureMatches(SECRET, { ...fields, userId: "33333333-3333-4333-8333-333333333333" }, parsed.signature)).toBe(false);
    expect(signatureMatches(SECRET, { ...fields, total: 279 }, parsed.signature)).toBe(false);
    expect(signatureMatches(SECRET, { ...fields, cartHash: cartHash("R001", []) }, parsed.signature)).toBe(false);
    expect(signatureMatches(SECRET, { ...fields, expiresAt: new Date(fields.expiresAt.getTime() + 1) }, parsed.signature)).toBe(false);
    expect(signatureMatches("another-secret-that-is-long-enough-456", fields, parsed.signature)).toBe(false);
  });

  test("a single flipped character in the signature fails", () => {
    const last = parsed.signature.at(-1) === "A" ? "B" : "A";
    expect(signatureMatches(SECRET, fields, parsed.signature.slice(0, -1) + last)).toBe(false);
  });

  test("anything not shaped like an id is rejected before any lookup", () => {
    for (const bad of ["", "abc", fields.rowId, `${fields.rowId}.short`, `zzzzzzzz-2222-4222-8222-222222222222.${parsed.signature}`, `'; drop table orders; --.${parsed.signature}`]) {
      expect(parseConfirmationId(bad)).toBeNull();
    }
  });
});
