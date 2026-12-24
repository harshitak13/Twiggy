import type { RequestHandler } from "express";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { trackOrder } from "../services/order.service.js";

// GET /api/orders/:id/stream: the order's status as Server-Sent Events, for live tracking.
// Status is computed when read, never stored (DECISIONS.md D20), so nothing "happens" in the database
// when an order moves on. The stream re-reads it on a timer and sends an event only when it changed.
//
// Events:
//   event: status   data: <the same JSON as GET /api/orders/:id>   (first one straight away)
//   ": heartbeat"   a comment line, ignored by EventSource; it keeps proxies from closing an idle stream
// The stream ends after DELIVERED or CANCELLED. A client that reconnects gets the current status again.

export type StreamTiming = { checkMs: number; heartbeatMs: number };
export const STREAM_TIMING: StreamTiming = { checkMs: 2_000, heartbeatMs: 15_000 };

const isFinal = (status: string) => status === "DELIVERED" || status === "CANCELLED";

export function orderStream(db: Db, now: () => Date, simSpeedup: number, timing: StreamTiming): RequestHandler<{ id: string }> {
  return async (req, res) => {
    const userId = userIdOf(req);
    const orderId = req.params.id;
    // Read once before sending any SSE header, so an unknown (or someone else's) order is the usual
    // JSON 404 from errorHandler, exactly like GET /api/orders/:id.
    let last = await trackOrder(db, userId, orderId, now(), simSpeedup);

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Asks buffering proxies (nginx and friends) to pass each event through at once.
      "X-Accel-Buffering": "no",
    });

    let stopped = false;
    const send = (text: string) => {
      if (!stopped) res.write(text);
    };
    const sendStatus = (order: typeof last) => send(`event: status\ndata: ${JSON.stringify(order)}\n\n`);

    sendStatus(last);
    if (isFinal(last.status)) {
      res.end();
      return;
    }

    let checking = false;
    const check = setInterval(async () => {
      // A slow database read must not pile up overlapping reads.
      if (checking) return;
      checking = true;
      try {
        const order = await trackOrder(db, userId, orderId, now(), simSpeedup);
        if (order.status !== last.status) {
          last = order;
          sendStatus(order);
        }
        if (isFinal(order.status)) stop();
      } catch (error) {
        // The headers are sent, so errorHandler can't answer any more; ending the stream is all we can do.
        console.error("order stream check failed", error);
        stop();
      } finally {
        checking = false;
      }
    }, timing.checkMs);
    const heartbeat = setInterval(() => send(": heartbeat\n\n"), timing.heartbeatMs);

    function stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(check);
      clearInterval(heartbeat);
      res.end();
    }
    // The browser went away (tab closed, EventSource.close()): stop reading the database for it.
    res.on("close", stop);
  };
}
