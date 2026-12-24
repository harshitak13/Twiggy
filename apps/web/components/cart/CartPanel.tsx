"use client";

import { CartOutput } from "@twiggy/shared";
import { useEffect, useState } from "react";
import { cartWarnings, safetyBadges } from "@/lib/receipt";

// The live cart. It refetches from the server whenever refreshKey changes (after any cart tool
// result), so it always shows the server's cart, never the model's description of it.
export function CartPanel({ refreshKey }: { refreshKey: number }) {
  const [cart, setCart] = useState<CartOutput | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/cart", { cache: "no-store" })
      .then((res) => res.json())
      .then((json: unknown) => {
        const parsed = CartOutput.safeParse(json);
        if (cancelled) return;
        setFailed(!parsed.success);
        if (parsed.success) setCart(parsed.data);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true; // a slower, older response must not overwrite a newer one
    };
  }, [refreshKey]);

  if (failed) return <Box><p className="text-sm text-red-600">Couldn't load the cart.</p></Box>;
  if (!cart) return <Box><p className="text-sm text-neutral-500">Loading cart…</p></Box>;
  if (cart.items.length === 0) return <Box><p className="text-sm text-neutral-500">Your cart is empty.</p></Box>;

  return (
    <Box>
      <p className="text-sm text-neutral-600">{cart.restaurant?.name}</p>
      <ul className="my-2 text-sm">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex justify-between">
            <span>{i.qty} × {i.name}</span>
            <span>₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-2 border-t pt-2 text-sm">
        <dt>Subtotal</dt><dd className="text-right">₹{cart.subtotal}</dd>
        <dt>Delivery</dt><dd className="text-right">₹{cart.delivery_fee}</dd>
        <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">₹{cart.total}</dd>
        {cart.eta_minutes !== null && <><dt>ETA</dt><dd className="text-right">~{cart.eta_minutes} min</dd></>}
      </dl>
      <div className="mt-2 flex flex-wrap gap-1">
        {safetyBadges(cart).map((b) => (
          <span key={b.label} className={`rounded px-1.5 py-0.5 text-xs ${b.ok ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
            {b.ok ? "✓" : "✗"} {b.label}
          </span>
        ))}
      </div>
      {cartWarnings(cart).map((w) => (
        <p key={w} className="mt-2 rounded bg-amber-50 p-2 text-xs text-amber-800">⚠ {w}</p>
      ))}
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-3">
      <h2 className="mb-1 font-semibold">Cart</h2>
      {children}
    </div>
  );
}
