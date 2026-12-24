"use client";

import { OrderOutput } from "@twiggy/shared";
import { useEffect, useRef, useState } from "react";
import { FINAL_STATUSES, statusLine } from "@/lib/orderStatus";

/** A status note in the chat. afterMessage = how many messages there were when it arrived. */
export type StatusNote = { key: string; text: string; afterMessage: number };

/**
 * Live status of the order placed in this chat, over Server-Sent Events
 * (app/api/orders/[id]/stream, which relays the API's stream). Returns the latest order for the
 * tracker panel, and one note per status change for the chat.
 */
export function useOrderStream(orderId: string | null, messageCount: number) {
  const [live, setLive] = useState<OrderOutput | null>(null);
  const [notes, setNotes] = useState<StatusNote[]>([]);

  // Read when an event arrives, to place the note after the messages that existed then. A ref, so a
  // new message doesn't tear down and reopen the stream.
  const messageCountRef = useRef(messageCount);
  useEffect(() => {
    messageCountRef.current = messageCount;
  }, [messageCount]);

  useEffect(() => {
    if (!orderId) return;
    const source = new EventSource(`/api/orders/${orderId}/stream`);
    source.addEventListener("status", (event: MessageEvent<string>) => {
      const parsed = OrderOutput.safeParse(parseJson(event.data));
      if (!parsed.success) return;
      const order = parsed.data;
      setLive(order);
      // EventSource reconnects by itself after a network blip, and the API then resends the current
      // status: show each status once.
      const key = `${order.order_id}:${order.status}`;
      setNotes((prev) =>
        prev.some((note) => note.key === key) ? prev : [...prev, { key, text: statusLine(order), afterMessage: messageCountRef.current }],
      );
      // The API ends the stream after these. Close ours, or EventSource would reconnect forever.
      if (FINAL_STATUSES.has(order.status)) source.close();
    });
    return () => source.close();
  }, [orderId]);

  return { live, notes };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
