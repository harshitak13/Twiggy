"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { GenieMessage } from "@/lib/chatMessage";
import { MessageView } from "./MessageView";
import type { StatusNote } from "./useOrderStream";
import { useReadAloud, useVoiceInput } from "./useVoice";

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
  // A finished spoken sentence is sent like a typed one: same route, same yes-gate.
  const voice = useVoiceInput((text) => {
    if (!busy) onSend(text);
  });
  const readAloud = useReadAloud(messages, busy);

  // Keep the newest message in view while it streams.
  // Braces, not an expression body: React calls whatever an effect returns as its cleanup, and
  // newer browsers make scrollIntoView return a Promise ("h is not a function" in production).
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, notes]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="flex justify-end border-b px-3 py-1 text-sm">
        <button
          type="button"
          onClick={readAloud.toggle}
          disabled={!readAloud.supported}
          aria-pressed={readAloud.enabled}
          title={readAloud.supported ? "Read Genie's replies aloud" : "This browser can't read text aloud"}
          className="rounded px-2 py-1 text-neutral-600 hover:bg-neutral-100 disabled:opacity-40"
        >
          {readAloud.enabled ? "🔊 Reading replies" : "🔈 Read replies"}
        </button>
      </div>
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
        {voice.error && <p className="text-sm text-amber-700">{voice.error}</p>}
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
        <button
          type="button"
          onClick={voice.listening ? voice.stop : voice.start}
          disabled={!voice.supported || busy}
          aria-pressed={voice.listening}
          aria-label={voice.listening ? "Stop listening" : "Speak to Genie"}
          title={voice.supported ? "Speak (English or Hinglish)" : "Voice input needs Chrome or Edge; type instead"}
          className={`rounded border px-3 disabled:opacity-40 ${voice.listening ? "animate-pulse border-red-500 text-red-600" : ""}`}
        >
          {voice.listening ? "■" : "🎤"}
        </button>
        <input
          value={voice.listening ? voice.interim : input}
          onChange={(e) => setInput(e.target.value)}
          readOnly={voice.listening}
          placeholder={voice.listening ? "Listening…" : "Ask Genie…"}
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
