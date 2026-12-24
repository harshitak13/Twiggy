"use client";

import { PreviewOutput } from "@twiggy/shared";
import { decisionLabel, type GenieMessage } from "@/lib/chatMessage";
import { readToolResult } from "@/lib/toolResult";
import { ConfirmationCard } from "./ConfirmationCard";
import { TraceCard } from "./TraceCard";

type Props = { message: GenieMessage; isLatest: boolean; busy: boolean; onAnswer: (text: string) => void };

export function MessageView({ message, isLatest, busy, onAnswer }: Props) {
  const isUser = message.role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 ${isUser ? "bg-orange-600 text-white" : "bg-neutral-100"}`}>
        {message.metadata?.decision && (
          <p className={`mb-1 text-xs ${message.metadata.decision.action === "ask" ? "text-amber-700" : "text-neutral-500"}`}>
            {decisionLabel(message.metadata.decision)}
          </p>
        )}
        {message.parts.map((part, i) => {
          const key = `${message.id}-${i}`;
          if (part.type === "text") return <p key={key} className="whitespace-pre-wrap">{part.text}</p>;
          if (part.type !== "dynamic-tool") return null;

          const card = <TraceCard key={key} part={part} latencyMs={message.metadata?.toolLatencyMs?.[part.toolCallId]} />;
          // Yes/Change only on the newest message: an older preview's confirmation id may be stale.
          const preview = isLatest && part.toolName === "preview_order" && part.state === "output-available" ? previewOf(part.output) : null;
          if (!preview) return card;
          return (
            <div key={key}>
              {card}
              <ConfirmationCard preview={preview} onAnswer={onAnswer} disabled={busy} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function previewOf(output: unknown): PreviewOutput | null {
  const outcome = readToolResult(output);
  if (outcome.status !== "ok") return null;
  const parsed = PreviewOutput.safeParse(outcome.data);
  return parsed.success ? parsed.data : null;
}
