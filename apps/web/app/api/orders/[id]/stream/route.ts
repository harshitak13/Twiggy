import { z } from "zod";
import { config } from "@/lib/config";
import { getSession } from "@/lib/session";

// Live order status for the chat (Server-Sent Events). The browser's EventSource can't send an
// Authorization header, and the API token must never reach the browser anyway. So the browser
// subscribes here with its session cookie, and this route opens the API's stream
// (GET /api/orders/:id/stream) with the session JWT and passes the bytes through unchanged.
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  // Order ids are UUIDs; anything else can't be an order, and never goes into the upstream URL.
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error: "not_found" }, { status: 404 });

  let upstream: Response;
  try {
    upstream = await fetch(`${config().API_BASE_URL}/api/orders/${id}/stream`, {
      headers: { authorization: `Bearer ${session.jwt}` },
      cache: "no-store",
      // When the browser goes away, close the API stream too, so it stops checking for nobody.
      signal: request.signal,
    });
  } catch {
    return Response.json({ error: "api_unreachable" }, { status: 503 });
  }
  if (!upstream.ok || !upstream.body) {
    return Response.json(await upstream.json().catch(() => ({ error: "http_error" })), { status: upstream.status });
  }

  return new Response(upstream.body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
