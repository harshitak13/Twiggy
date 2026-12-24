import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { ProfileOutput } from "@twiggy/shared";
import { convertToModelMessages, generateText, isStepCount, Output, streamText, toUIMessageStream, type LanguageModel, type Tool, type UIMessageChunk } from "ai";
import { z } from "zod";
import type { Decision, GenieMessage, GenieMetadata } from "./chatMessage";
import { checkPlace, classifyReply, conversationState, lastExchange, nextState, type GateState } from "./confirmGate";
import { genieInstructions } from "./genie-prompt";
import { decide, extractSlots, foodSignal, type Slots } from "./intent";
import { readToolResult } from "./toolResult";

// One Genie turn. The tools come from the API's /mcp, called with the user's own tg_ token: the
// same tools and the same server guardrails as any other MCP client, with no private shortcuts.
// Used by app/api/chat/route.ts and by the scripted conversations in tests/agent.e2e.ts.

export type GenieTurn = {
  messages: GenieMessage[];
  mcpUrl: string;
  mcpToken: string;
  model: LanguageModel;
};

const MAX_STEPS = 10;

export async function runGenieTurn({ messages, mcpUrl, mcpToken, model }: GenieTurn): Promise<ReadableStream<UIMessageChunk>> {
  const client = await createMCPClient({
    transport: { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${mcpToken}` }, redirect: "error" },
  });
  try {
    const mcpTools = await client.tools();
    const profile = await loadProfile(client);
    let gate = conversationState(messages);
    const { userText, assistantText } = lastExchange(messages);
    const { decision, slots } = await decideTurn(client, model, messages, gate, userText);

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

    const result = streamText({
      model,
      instructions: genieInstructions(profile, decision, slots),
      messages: await convertToModelMessages(messages, { tools, ignoreIncompleteToolCalls: true }),
      tools,
      // An "ask" turn may only talk: the question is enforced here, not left to the prompt.
      toolChoice: decision.action === "ask" ? "none" : "auto",
      stopWhen: isStepCount(MAX_STEPS),
      onEnd: () => client.close(),
      onError: () => client.close(),
    });

    return toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      messageMetadata: ({ part }): GenieMetadata | undefined => {
        if (part.type === "start") return { decision };
        if (part.type === "finish-step" || part.type === "finish") return { decision, toolLatencyMs: { ...latencyMs } };
        return undefined;
      },
    });
  } catch (error) {
    await client.close();
    throw error;
  }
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
): Promise<{ decision: Decision; slots: Slots | null }> {
  // A plain yes to a preview needs no extraction call.
  if (gate.stage === "PREVIEWED" && classifyReply(userText) === "yes") {
    return { decision: { action: "act", reason: "reply to the order preview" }, slots: null };
  }
  const previous = messages.findLast((m) => m.role === "assistant");
  const justAskedQuestion = previous?.metadata?.decision?.action === "ask";
  const slots = await extractSlots(model, messages);
  // Order history only matters for a vague request, so it's only looked up then.
  const vague = slots.kind === "food_request" && !foodSignal(slots.food) && !slots.restaurant;
  const hasOrderHistory = vague ? await hasPastOrder(client) : false;
  return { decision: decide(slots, { justAskedQuestion, hasOrderHistory }), slots };
}

async function hasPastOrder(client: MCPClient): Promise<boolean> {
  // track_order without an id returns the latest order, or not_found.
  return readToolResult(await client.callTool({ name: "track_order", arguments: {} })).status === "ok";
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
