"use client";

import { useChat } from "@ai-sdk/react";
import { CartPanel } from "@/components/cart/CartPanel";
import { OrderTracker } from "@/components/cart/OrderTracker";
import { finishedCartCalls, type GenieMessage } from "@/lib/chatMessage";
import { ChatPanel } from "./ChatPanel";

export function ChatWorkspace() {
  const { messages, sendMessage, status, error, stop } = useChat<GenieMessage>();
  const busy = status === "submitted" || status === "streaming";
  const refreshKey = finishedCartCalls(messages);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1fr_340px]">
      <ChatPanel messages={messages} busy={busy} error={error} onSend={(text) => sendMessage({ text })} onStop={stop} />
      <aside className="flex flex-col gap-3 overflow-y-auto border-l bg-neutral-50 p-3">
        <CartPanel refreshKey={refreshKey} />
        <OrderTracker refreshKey={refreshKey} />
      </aside>
    </div>
  );
}

