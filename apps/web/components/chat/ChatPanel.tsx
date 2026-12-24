"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { GenieMessage } from "@/lib/chatMessage";
import { MessageView } from "./MessageView";
import type { StatusNote } from "./useOrderStream";

type Props = {
  messages: GenieMessage[];
  // Live order status, shown between messages in the order it arrived.
  notes: StatusNote[];
  busy: boolean;
  error: Error | undefined;
  onSend: (text: string) => void;
  onStop: () => void;
};

export function ChatPanel({ messages, notes, busy, error, onSend, onStop }: Props) {
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  // Keep the newest message in view while it streams.
  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [messages, notes]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 && (
          <p className="mt-20 text-center text-neutral-500">Tell Genie what you feel like eating, e.g. “something spicy under ₹400”.</p>
        )}
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            <MessageView message={m} isLatest={i === messages.length - 1} busy={busy} onAnswer={onSend} />
            {notes
              .filter((note) => note.afterMessage === i + 1)
              .map((note) => (
                <p key={note.key} role="status" className="text-center text-sm text-neutral-500">
                  {note.text}
                </p>
              ))}
          </Fragment>
        ))}
        {error && <p className="text-sm text-red-600">Genie hit a problem: {error.message}. Try sending again.</p>}
        <div ref={bottom} />
      </div>
      <form
        className="flex gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() === "" || busy) return;
          onSend(input);
          setInput("");
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Genie…"
          className="flex-1 rounded border px-3 py-2"
        />
        {busy ? (
          <button type="button" onClick={onStop} className="rounded border px-4">Stop</button>
        ) : (
          <button className="rounded bg-orange-600 px-4 text-white">Send</button>
        )}
      </form>
    </section>
  );
}
