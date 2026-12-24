import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { Decision, GenieMessage } from "./chatMessage";
import { textOf } from "./confirmGate";

// Ask-vs-act, decided in code (DECISIONS.md D27). A cheap structured call reads the conversation
// into slots; then `decide()`, a plain function, picks: act now, or ask exactly ONE question.
// The model never decides on its own whether to interrogate the user.

export const Slots = z.object({
  kind: z
    .enum(["food_request", "cart_edit", "confirmation", "order_status", "other"])
    .describe("What the latest user message is: a new food request, an edit of the cart, a yes/no to a preview, tracking or cancelling, or anything else"),
  food: z
    .string()
    .nullable()
    .describe("Dish, cuisine or mood the user named (e.g. 'masala dosa', 'chinese', 'something spicy'). null for 'I'm hungry', 'anything', 'food', 'order something'"),
  restaurant: z.string().nullable().describe("A restaurant the user named, or null"),
  budget: z.number().nullable().describe("A rupee limit the user stated for this order, or null"),
  max_eta_minutes: z.number().nullable(),
  spice: z.enum(["mild", "medium", "hot"]).nullable(),
  quantity: z.number().nullable(),
  people: z.number().nullable(),
  contradiction: z
    .string()
    .nullable()
    .describe("If the request contradicts itself (e.g. 'veg chicken biryani', 'very spicy but not spicy at all'), say how; else null"),
});
export type Slots = z.infer<typeof Slots>;


export type DecisionContext = {
  // Genie's previous message was a clarifying question (its decision was "ask").
  justAskedQuestion: boolean;
  hasOrderHistory: boolean;
};

// Words that name no food at all. Small models fill the food slot with them ("I'm hungry" ->
// food: "anything"), so they're cleared in code rather than trusted (EVAL_LOG.md E3).
const NO_FOOD = /^(any|anything|something|some ?thing|food|khana|kuch bhi|kuch|hungry|meal|whatever|order|order something|something to eat|kuch khana)$/i;

export function foodSignal(food: string | null): string | null {
  const cleaned = food?.trim() ?? "";
  return cleaned === "" || NO_FOOD.test(cleaned) ? null : cleaned;
}

/** The rule. Pure, so it's tested directly (intent.test.ts). */
export function decide(slots: Slots, ctx: DecisionContext): Decision {
  // One question at most: once the user has answered, act with defaults, whatever they said.
  if (ctx.justAskedQuestion) return { action: "act", reason: "user answered the clarifying question; use defaults for the rest" };
  if (slots.contradiction) return { action: "ask", reason: `contradictory request: ${slots.contradiction}` };
  if (slots.kind === "food_request" && !foodSignal(slots.food) && !slots.restaurant && !ctx.hasOrderHistory) {
    // The dish type splits the menu more than any other slot; budget, ETA and rating have defaults.
    return { action: "ask", reason: "missing dish type" };
  }
  return { action: "act", reason: slots.kind === "food_request" ? "enough to search" : slots.kind.replace("_", " ") };
}

/** The extraction call: only the last few messages, text only, so it stays cheap. */
export async function extractSlots(model: LanguageModel, messages: GenieMessage[]): Promise<Slots> {
  const transcript = messages
    .slice(-6)
    .map((m) => `${m.role === "user" ? "User" : "Genie"}: ${textOf(m)}`)
    .join("\n");
  const { output } = await generateText({
    model,
    output: Output.object({ schema: Slots }),
    instructions:
      "Extract what the user wants from this food-ordering chat. Read the whole transcript, but classify the LATEST user message. " +
      "Only use what the user actually said; use null for anything not said. Users may write in English, Hindi or Hinglish.",
    prompt: transcript,
  });
  return output;
}

