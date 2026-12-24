import { OrderOutput } from "@twiggy/shared";
import { z } from "zod";
import { apiFetch } from "@/lib/api";
import { getSession } from "@/lib/session";

const OrderList = z.object({ orders: z.array(OrderOutput) });

// The order tracker shows the newest order (the API lists newest first), or nothing.
export async function GET() {
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/api/orders", { token: session.jwt });
  if (!res.ok) return Response.json(res.error, { status: res.status });
  return Response.json({ order: OrderList.parse(res.data).orders[0] ?? null });
}
