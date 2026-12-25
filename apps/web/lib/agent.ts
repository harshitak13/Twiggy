import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { ProfileOutput, UsualsOutput } from "@twiggy/shared";
import { convertToModelMessages, generateText, isStepCount, Output, streamText, toUIMessageStream, type LanguageModel, type Tool, type UIMessageChunk } from "ai";
import { z } from "zod";
import type { Decision, GenieMessage, GenieMetadata } from "./chatMessage";
import { checkPlace, classifyReply, conversationState, lastExchange, nextState, type GateState } from "./confirmGate";
import { genieInstructions } from "./genie-prompt";
import { decide, extractSlots, wantsUsuals, type Slots } from "./intent";
import { replyLanguage } from "./language";
import { readToolResult } from "./toolResult";

// One Genie turn. The tools come from the API's /mcp, called with the user's own tg_ token: the
// same tools and the same server guardrails as any other MCP client, with no private shortcuts.
// Used by app/api/chat/route.ts and by the scripted conversations in tests/agent.e2e.ts.

export type GenieTurn = {
  messages: GenieMessage[];
  mcpUrl: string;
  mcpToken: string;
  model: LanguageModel;
  // The time for the meal-time hint. The chat route passes the real clock; tests pass a fixed one.
  now: Date;
};

const MAX_STEPS = 10;

export async function runGenieTurn({ messages, mcpUrl, mcpToken, model, now }: GenieTurn): Promise<ReadableStream<UIMessageChunk>> {
  const client = await createMCPClient({
    transport: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${mcpToken}` }, redirect: "error" },
  });
  try {
    const mcpTools = await client.tools();
    const profile = await loadProfile(client);
    let gate = conversationState(messages);
    const { userText, assistantText } = lastExchange(messages);
    const { decision, slots, usuals } = await decideTurn(client, model, messages, gate, userText);
    // The usual Genie offered last turn, if any: on a yes, this turn adds exactly that.
    const offeredUsual = messages.findLast((m) => m.role === "assistant")?.metadata?.offeredUsual ?? null;
    // ...and the one offered this turn, remembered in this message's metadata for the next.
    const metadata: GenieMetadata = decision.offersUsual && usuals?.suggestion ? { decision, offeredUsual: usuals.suggestion } : { decision };

    const latencyMs: Record<string, number> = {};
    const tools: Record<string, Tool> = {};
    for (const [name, tool] of Object.entries(mcpTools)) {
      tools[name] = {
        ...tool,
        execute: async (input: unknown, options) => {
          const started = Date.now();
          try {
            const output =
              name === "place_order" ? await gatedPlaceOrder(tool, gate, userText, assistantText, model, options) : await tool.execute(input, options);
            // Tool results during this turn haven't been seen by the user yet (shownToUser: false).
            const outcome = readToolResult(output);
            if (outcome.status === "ok") gate = nextState(gate, name, outcome.data, false);
            return output;
          } finally {
            latencyMs[options.toolCallId] = Date.now() - started;
          }
        },
      };
    }

    // An "ask" turn may only talk, and that is enforced here, not left to the prompt: the model gets
    // no tools and only the text of the conversation. Forbidding tools (toolChoice "none") wasn't
    // enough: a model that sees earlier tool calls may call one anyway, and the SDK then fails the
    // whole turn with ToolChoiceViolationError and no reply at all (EVAL_LOG.md E8).
    const asking = decision.action === "ask";
    const result = streamText({
      model,
      instructions: genieInstructions({ profile, decision, slots, usuals, offeredUsual, language: replyLanguage(userText), now }),
      messages: asking
        ? await convertToModelMessages(textOnly(messages))
        : await convertToModelMessages(messages, { tools, ignoreIncompleteToolCalls: true }),
      tools: asking ? {} : tools,
      stopWhen: isStepCount(MAX_STEPS),
      onEnd: () => client.close(),
      onError: ({ error }) => {
        // The browser only sees "An error occurred."; the cause belongs in the server log.
        console.error("Genie stream failed:", error);
        return client.close();
      },
    });

    return toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      // What the browser sees when the model call fails. The SDK's default is "An error occurred.",
      // which hid a quota problem from the user and from the eval (EVAL_LOG.md E9).
      onError: genieErrorText,
      // Tool results keep their own text (refusals are results, not errors, anyway).
      redactToolErrors: false,
      messageMetadata: ({ part }): GenieMetadata | undefined => {
        if (part.type === "start") return metadata;
        if (part.type === "finish-step" || part.type === "finish") return { ...metadata, toolLatencyMs: { ...latencyMs } };
        return undefined;
      },
    });
  } catch (error) {
    await client.close();
    throw error;
  }
}

const RATE_LIMITED = /429|quota|rate.?limit|RESOURCE_EXHAUSTED/i;

/** A user-safe error line: says whether waiting will help, and never leaks keys or internals. */
export function genieErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return RATE_LIMITED.test(message)
    ? "Genie's language model is rate limited (over its quota) right now. Try again in a minute."
    : "Genie's language model failed on this message. Try sending it again.";
}

/** The conversation without tool calls and results: what an "ask" turn's model sees. */
function textOnly(messages: GenieMessage[]): GenieMessage[] {
  return messages
    .map((m) => ({ ...m, parts: m.parts.filter((part) => part.type === "text") }))
    .filter((m) => m.parts.length > 0);
}

/** The profile summary for the prompt, through the MCP get_profile tool like any other client. */
async function loadProfile(client: MCPClient): Promise<ProfileOutput | null> {
  const outcome = readToolResult(await client.callTool({ name: "get_profile", arguments: {} }));
  const parsed = ProfileOutput.safeParse(outcome.status === "ok" ? outcome.data : null);
  return parsed.success ? parsed.data : null;
}

async function decideTurn(
  client: MCPClient,
  model: LanguageModel,
  messages: GenieMessage[],
  gate: GateState,
  userText: string,
): Promise<{ decision: Decision; slots: Slots | null; usuals: UsualsOutput | null }> {
  // A plain yes to a preview needs no extraction call.
  if (gate.stage === "PREVIEWED" && classifyReply(userText) === "yes") {
    return { decision: { action: "act", reason: "reply to the order preview" }, slots: null, usuals: null };
  }
  const previous = messages.findLast((m) => m.role === "assistant");
  const justAskedQuestion = previous?.metadata?.decision?.action === "ask";
  const slots = await extractSlots(model, messages);
  // The usuals only matter for "the usual", a greeting or a vague request, so they're only looked up then.
  const usuals = wantsUsuals(slots) ? await loadUsuals(client) : null;
  return { decision: decide(slots, { justAskedQuestion, usuals }), slots, usuals };
}

/** The user's usuals through the MCP get_usuals tool, already re-checked against today's profile. */
async function loadUsuals(client: MCPClient): Promise<UsualsOutput | null> {
  const outcome = readToolResult(await client.callTool({ name: "get_usuals", arguments: {} }));
  const parsed = UsualsOutput.safeParse(outcome.status === "ok" ? outcome.data : null);
  return parsed.success ? parsed.data : null;
}

/** place_order behind the yes-gate. A refusal is returned in the same shape as a server refusal. */
async function gatedPlaceOrder(
  tool: Tool,
  gate: GateState,
  userText: string,
  assistantText: string,
  model: LanguageModel,
  options: Parameters<NonNullable<Tool["execute"]>>[1],
): Promise<unknown> {
  const verdict = classifyReply(userText);
  const userSaidYes = verdict === "yes" || (verdict === "unclear" && (await llmSaysYes(model, assistantText, userText)));
  const decision = checkPlace(gate, userSaidYes, assistantText);
  if (!decision.allow) {
    const body = { code: decision.code, message: decision.message, next_step: decision.next_step, blocked_by: "genie" };
    return { isError: true, content: [{ type: "text", text: `Refused (${decision.code}): ${decision.message}\n\n${JSON.stringify(body)}` }] };
  }
  if (!tool.execute) throw new Error("place_order has no execute function");
  return tool.execute(decision.args, options);
}

/** The LLM fallback for replies the regex can't call ("sounds good", "chalega"). */
async function llmSaysYes(model: LanguageModel, assistantText: string, userText: string): Promise<boolean> {
  const { output } = await generateText({
    model,
    output: Output.object({ schema: z.object({ confirms_order: z.boolean() }) }),
    instructions:
      "Genie asked the user to confirm a food order. Does the user's reply clearly confirm placing it now, without asking for changes? " +
      "Any doubt, question or edit means false. Replies may be in English, Hindi or Hinglish.",
    prompt: `Genie: ${assistantText}\nUser: ${userText}`,
  });
  return output.confirms_order;
}
