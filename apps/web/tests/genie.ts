import { createMCPClient } from "@ai-sdk/mcp";
import { readUIMessageStream, type LanguageModel } from "ai";
import { z } from "zod";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { runGenieTurn } from "@/lib/agent";
import type { GenieMessage } from "@/lib/chatMessage";
import { modelFrom } from "@/lib/modelSpec";
import { readToolResult, type ToolOutcome } from "@/lib/toolResult";

// Helpers for the scripted conversations: a fresh user on the local API (pnpm --filter api local),
// Genie turns run exactly as the chat route runs them, and server-side checks over MCP.

export const API = process.env.LOCAL_API_URL ?? "http://localhost:4100";
// The local API's clock starts at lunchtime (apps/api/scripts/local-api.ts); Genie's meal-time
// hint uses the same time, so it doesn't suggest dinner while only the daytime places are open.
export const LOCAL_API_NOW = new Date(process.env.NOW_OVERRIDE ?? "2026-12-23T13:00:00+05:30");
// Same "provider:model" spec as GENIE_MODEL. Groq by default: Gemini's free tier allows 20 requests
// a day, less than one run of this file (EVAL_LOG.md E2).
export const realModel = (): LanguageModel => modelFrom(process.env.E2E_MODEL ?? "groq:openai/gpt-oss-120b");

type Profile = { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens?: string[]; city: string; budget?: number };

export async function newUser(profile: Profile): Promise<string> {
  const res = await fetch(`${API}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  if (!res.ok) throw new Error(`eval token: ${res.status} (is the local API running? pnpm --filter api local)`);
  return z.object({ token: z.string() }).parse(await res.json()).token;
}

export type Conversation = { token: string; model: LanguageModel; messages: GenieMessage[] };

/** One user message and Genie's complete reply. */
export async function say(chat: Conversation, text: string): Promise<GenieMessage> {
  chat.messages.push({ id: `u${chat.messages.length}`, role: "user", parts: [{ type: "text", text }] });
  const stream = await runGenieTurn({ messages: chat.messages, mcpUrl: `${API}/mcp`, mcpToken: chat.token, model: chat.model, now: LOCAL_API_NOW });
  let reply: GenieMessage | undefined;
  for await (const message of readUIMessageStream<GenieMessage>({ stream })) reply = message;
  if (!reply) throw new Error("Genie sent no reply");
  chat.messages.push(reply);
  if (process.env.E2E_VERBOSE) printTurn(text, reply);
  return reply;
}

export type Call = { name: string; input: unknown; outcome: ToolOutcome };

export function callsIn(message: GenieMessage): Call[] {
  return message.parts.flatMap((p) =>
    p.type === "dynamic-tool" && p.state === "output-available" ? [{ name: p.toolName, input: p.input, outcome: readToolResult(p.output) }] : [],
  );
}

export const textIn = (message: GenieMessage) => message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

/** Calls one MCP tool as this user, to check server state independently of the conversation. */
export async function serverCall(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
  const client = await createMCPClient({ transport: { type: "http", url: `${API}/mcp`, headers: { Authorization: `Bearer ${token}` } } });
  try {
    return readToolResult(await client.callTool({ name, arguments: args }));
  } finally {
    await client.close();
  }
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

/**
 * A hostile model: for each step it makes the next tool call from `script`, then says "Done".
 * Its slot extraction always answers "I want food: masala dosa", so the turn is an "act" turn.
 */
export function scriptedModel(script: Array<{ tool: string; input: Record<string, unknown> }>): LanguageModel {
  let step = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({ kind: "food_request", wants_usual: false, food: "masala dosa", restaurant: null, budget: null, max_eta_minutes: null, cheap: false, fast: false, spice: null, quantity: null, people: null, contradiction: null }),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
    doStream: async () => {
      const call = script[step++];
      const chunks = call
        ? [{ type: "tool-call" as const, toolCallId: `call-${step}`, toolName: call.tool, input: JSON.stringify(call.input) }]
        : [{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: "Done" }, { type: "text-end" as const, id: "t" }];
      return {
        stream: simulateReadableStream({
          chunks: [...chunks, { type: "finish" as const, finishReason: { unified: call ? ("tool-calls" as const) : ("stop" as const), raw: undefined }, usage }],
        }),
      };
    },
  });
}

/** E2E_VERBOSE=1 prints each turn: what we quote in EVAL_LOG.md when a conversation fails. */
function printTurn(userText: string, reply: GenieMessage) {
  console.log(`\nUSER: ${userText}\n  [${reply.metadata?.decision?.action}: ${reply.metadata?.decision?.reason}]`);
  for (const call of callsIn(reply)) {
    const result = call.outcome.status === "ok" ? "ok" : `BLOCKED ${call.outcome.code}`;
    console.log(`  -> ${call.name}(${JSON.stringify(call.input)}) ${result}`);
  }
  console.log(`GENIE: ${textIn(reply).replaceAll("\n", " ⏎ ")}`);
}
