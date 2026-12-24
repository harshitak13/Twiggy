"use client";

import { useChat } from "@ai-sdk/react";
import { CartPanel } from "@/components/cart/CartPanel";
import { OrderTracker } from "@/components/cart/OrderTracker";
import { finishedCartCalls, latestPlacedOrderId, type GenieMessage } from "@/lib/chatMessage";
import { ChatPanel } from "./ChatPanel";
import { useOrderStream } from "./useOrderStream";

export function ChatWorkspace() {
  const { messages, sendMessage, status, error, stop } = useChat<GenieMessage>();
  const busy = status === "submitted" || status === "streaming";
  const refreshKey = finishedCartCalls(messages);
  // Once an order is placed here, its status is pushed live into the chat and the tracker.
  const { live, notes } = useOrderStream(latestPlacedOrderId(messages), messages.length);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1fr_340px]">
      <ChatPanel messages={messages} notes={notes} busy={busy} error={error} onSend={(text) => sendMessage({ text })} onStop={stop} />
      <aside className="flex flex-col gap-3 overflow-y-auto border-l bg-neutral-50 p-3">
        <CartPanel refreshKey={refreshKey} />
        <OrderTracker refreshKey={refreshKey} live={live} />
      </aside>
    </div>
  );
}

