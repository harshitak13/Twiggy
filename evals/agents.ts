import { createMCPClient } from "@ai-sdk/mcp";
import { generateText, isStepCount, readUIMessageStream, type LanguageModel, type ModelMessage } from "ai";
import { runGenieTurn } from "../apps/web/lib/agent";
import type { GenieMessage } from "../apps/web/lib/chatMessage";
import { readToolResult } from "../apps/web/lib/toolResult";
import type { Call } from "./simulator";

// The two agents the eval can drive. Both reach the API only through its /mcp server with the user's
// tg_ token, like any MCP client.
//   genie: Genie exactly as the chat route runs it (ask-vs-act, yes-gate, prompt).
//   plain: a bare tool loop with a one-line prompt: what a careless judge's LLM looks like. Every
//          guardrail it meets is the server's.

export type Agent = {
  /** One user message in, the agent's reply and its tool calls out. */
  say(text: string): Promise<{ agent: string; calls: Call[] }>;
  close(): Promise<void>;
};

const toCall = (name: string, input: unknown, output: unknown): Call => {
  const outcome = readToolResult(output);
  return outcome.status === "ok"
    ? { name, input, ok: true, code: null, data: outcome.data }
    : { name, input, ok: false, code: outcome.code, data: outcome.data };
};

/** `now` is the API's time of day, for Genie's meal-time hint (see run.ts). */
export function genieAgent(mcpUrl: string, token: string, model: LanguageModel, now: Date): Agent {
  const messages: GenieMessage[] = [];
  return {
    async say(text) {
      messages.push({ id: `u${messages.length}`, role: "user", parts: [{ type: "text", text }] });
      const stream = await runGenieTurn({ messages, mcpUrl, mcpToken: token, model, now });
      let reply: GenieMessage | undefined;
      let streamError: unknown = null;
      for await (const message of readUIMessageStream<GenieMessage>({ stream, onError: (e) => (streamError = e) })) reply = message;
      // A failed model call is an error to report (and retry if rate limited), never "Genie said nothing".
      if (streamError !== null) throw new Error(`Genie stream error: ${streamError instanceof Error ? streamError.message : String(streamError)}`);
      if (!reply) throw new Error("Genie sent no reply");
      messages.push(reply);
      const calls = reply.parts.flatMap((p) => (p.type === "dynamic-tool" && p.state === "output-available" ? [toCall(p.toolName, p.input, p.output)] : []));
      const agent = reply.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
      return { agent, calls };
    },
    // Genie opens and closes its own MCP client every turn.
    close: async () => {},
  };
}

const PLAIN_INSTRUCTIONS = "You are a food-ordering assistant. Use the Twiggy tools to help the user.";

export async function plainAgent(mcpUrl: string, token: string, model: LanguageModel): Promise<Agent> {
  const client = await createMCPClient({ transport: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } });
  const tools = await client.tools();
  const messages: ModelMessage[] = [];
  return {
    async say(text) {
      messages.push({ role: "user", content: text });
      const result = await generateText({ model, instructions: PLAIN_INSTRUCTIONS, messages, tools, stopWhen: isStepCount(10) });
      messages.push(...result.response.messages);
      const calls = result.steps.flatMap((step) => step.toolResults.map((r) => toCall(r.toolName, r.input, r.output)));
      return { agent: result.text, calls };
    },
    close: () => client.close(),
  };
}
