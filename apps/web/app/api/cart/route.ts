import { apiFetch } from "@/lib/api";
import { getSession } from "@/lib/session";

// Lets the cart panel refetch the cart with the session's JWT, which stays on the server.
export async function GET() {
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const res = await apiFetch("/api/cart", { token: session.jwt });
  return Response.json(res.ok ? res.data : res.error, { status: res.status });
}
