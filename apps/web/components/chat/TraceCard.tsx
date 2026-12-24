"use client";

import type { DynamicToolUIPart } from "ai";
import { readToolResult } from "@/lib/toolResult";

// One collapsible card per tool call: name, arguments, outcome and latency. Guardrail refusals are
// shown in red with the guard's name, so a viewer can see the server, not the model, said no.
export function TraceCard({ part, latencyMs }: { part: DynamicToolUIPart; latencyMs?: number }) {
  const running = part.state === "input-streaming" || part.state === "input-available";
  const outcome = part.state === "output-available" ? readToolResult(part.output) : null;
  const failed = part.state === "output-error";
  const blocked = outcome?.status === "blocked";

  const tone = running ? "border-neutral-300 bg-neutral-50" : blocked || failed ? "border-red-300 bg-red-50" : "border-green-300 bg-green-50";
  const status = running ? "running…" : failed ? "error" : blocked ? outcome.code : "ok";

  return (
    <details className={`my-1 rounded border text-xs ${tone}`}>
      <summary className="flex cursor-pointer items-center gap-2 px-2 py-1">
        <span className="font-mono font-semibold">{part.toolName}</span>
        <span className={blocked || failed ? "text-red-700" : running ? "text-neutral-500" : "text-green-700"}>{status}</span>
        {latencyMs !== undefined && <span className="text-neutral-500">{latencyMs} ms</span>}
        {blocked && <span className="ml-auto rounded bg-red-600 px-1.5 py-0.5 text-white">{outcome.badge}</span>}
      </summary>
      <div className="flex flex-col gap-1 border-t px-2 py-1">
        <Json label="args" value={part.input} />
        {outcome && <p className="text-neutral-700">{outcome.status === "ok" ? outcome.summary : outcome.message}</p>}
        {outcome?.data && <Json label="result" value={outcome.data} />}
        {failed && <p className="text-red-700">{part.errorText}</p>}
      </div>
    </details>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <span className="text-neutral-500">{label}</span>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono">{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}
