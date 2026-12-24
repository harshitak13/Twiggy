import { NavBar } from "@/components/layout/NavBar";
import { loadOrders, requireSession } from "@/lib/dal";

const STATUS_STYLE: Record<string, string> = {
  DELIVERED: "bg-green-100 text-green-800",
  CANCELLED: "bg-neutral-200 text-neutral-700",
};

export default async function OrdersPage() {
  const session = await requireSession();
  const { orders } = await loadOrders(session);

  return (
    <>
      <NavBar email={session.email} />
      <main className="mx-auto max-w-2xl p-6">
        <h1 className="mb-4 text-xl font-semibold">Your orders</h1>
        {orders.length === 0 && <p className="text-neutral-600">No orders yet. Ask Genie for something tasty.</p>}
        <ul className="flex flex-col gap-3">
          {orders.map((o) => (
            <li key={o.order_id} className="rounded-lg border p-4">
              <div className="flex items-center justify-between">
                <span className="font-medium">{o.restaurant.name}</span>
                <span className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLE[o.status] ?? "bg-orange-100 text-orange-800"}`}>
                  {o.status.replaceAll("_", " ")}
                </span>
              </div>
              <p className="text-sm text-neutral-600">
                {o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}
              </p>
              <p className="text-sm">
                ₹{o.total} · placed {new Date(o.placed_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                {o.eta_remaining_minutes !== null && o.eta_remaining_minutes > 0 && ` · arriving in ~${o.eta_remaining_minutes} min`}
              </p>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
