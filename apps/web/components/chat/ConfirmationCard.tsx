"use client";

import type { PreviewOutput } from "@twiggy/shared";

// Shown under a successful preview_order. "Yes" just sends "yes" as the user's message: the agent
// still has to call place_order with the confirmation id, and the server still checks everything.
type Props = { preview: PreviewOutput; onAnswer: (text: string) => void; disabled: boolean };

export function ConfirmationCard({ preview, onAnswer, disabled }: Props) {
  const { summary } = preview;
  return (
    <div className="my-2 rounded-lg border border-orange-300 bg-orange-50 p-3 text-sm">
      <p className="font-medium">Confirm your order from {summary.restaurant?.name}</p>
      <ul className="my-1">
        {summary.items.map((i) => (
          <li key={i.dish_id}>
            {i.qty} × {i.name} <span className="text-neutral-500">₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <p>
        Total <b>₹{summary.total}</b> (incl. ₹{summary.delivery_fee} delivery)
        {summary.eta_minutes !== null && ` · about ${summary.eta_minutes} min`}
      </p>
      <p className="text-neutral-600">Deliver to {preview.deliver_to}</p>
      {preview.requires_high_value_ack && <p className="text-amber-700">Above ₹{summary.high_value_threshold}: you will be asked to confirm the exact amount.</p>}
      {preview.requires_over_budget_ack && <p className="text-amber-700">This is over your ₹{summary.budget} budget.</p>}
      <div className="mt-2 flex gap-2">
        <button disabled={disabled} onClick={() => onAnswer("yes")} className="rounded bg-orange-600 px-4 py-1 text-white disabled:opacity-50">
          Yes, place it
        </button>
        <button disabled={disabled} onClick={() => onAnswer("I want to change the order")} className="rounded border px-4 py-1 disabled:opacity-50">
          Change
        </button>
      </div>
    </div>
  );
}
