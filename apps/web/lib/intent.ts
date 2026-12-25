import type { UsualsOutput } from "@twiggy/shared";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { Decision, GenieMessage } from "./chatMessage";
import { textOf } from "./confirmGate";

// Ask-vs-act, decided in code (DECISIONS.md D27). A cheap structured call reads the conversation
// into slots; then `decide()`, a plain function, picks: act now, or ask exactly ONE question.
// The model never decides on its own whether to interrogate the user.

export const Slots = z.object({
  kind: z
    .enum(["food_request", "cart_edit", "confirmation", "order_status", "greeting", "other"])
    .describe(
      "What the latest user message is: a new food request, an edit of the cart, a yes/no to a question or preview, tracking or cancelling, a bare greeting ('hi', 'namaste'), or anything else",
    ),
  wants_usual: z
    .boolean()
    .describe("true if the user asks for their usual or a past order again: 'the usual', 'same as last time', 'something like last time', 'jo pichli baar mangaya tha'"),
  food: z
    .string()
    .nullable()
    .describe("Dish, cuisine or mood the user named (e.g. 'masala dosa', 'chinese', 'something spicy'). null for 'I'm hungry', 'anything', 'food', 'order something', 'kuch khana', 'kuch bhi'"),
  restaurant: z.string().nullable().describe("A restaurant the user named, or null"),
  budget: z.number().nullable().describe("A rupee limit the user stated for this order, or null"),
  max_eta_minutes: z.number().nullable(),
  spice: z
    .enum(["mild", "medium", "hot"])
    .nullable()
    .describe("hot for 'spicy', 'teekha', 'mirchi wala'; mild for 'not spicy', 'kam teekha', 'halka', 'bina mirchi'; else null"),
  // Hinglish users say "sasta" and "jaldi" without a number; these carry that to the prompt.
  cheap: z.boolean().describe("true if the user wants it cheap: 'cheap', 'sasta', 'budget wala', 'kam paise mein'"),
  fast: z.boolean().describe("true if the user wants it quickly: 'quick', 'fast', 'jaldi', 'abhi chahiye', 'asap'"),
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
  // The user's usuals (get_usuals), looked up only when wantsUsuals(slots) is true; otherwise null.
  usuals: UsualsOutput | null;
};

// Words that name no food at all. Small models fill the food slot with them ("I'm hungry" ->
// food: "anything"), so they're cleared in code rather than trusted (EVAL_LOG.md E3).
const NO_FOOD = /^(any|anything|something|some ?thing|food|khana|kuch bhi|kuch|hungry|meal|whatever|order|order something|something to eat|kuch khana)$/i;

export function foodSignal(food: string | null): string | null {
  const cleaned = food?.trim() ?? "";
  return cleaned === "" || NO_FOOD.test(cleaned) ? null : cleaned;
}

const namesFood = (slots: Slots) => foodSignal(slots.food) !== null || slots.restaurant !== null;

/** "The usual", a greeting, or a food request with nothing to search for: the user's usuals may answer it. */
export function wantsUsuals(slots: Slots): boolean {
  return slots.wants_usual || slots.kind === "greeting" || (slots.kind === "food_request" && !namesFood(slots));
}

/** The rule. Pure, so it's tested directly (intent.test.ts). */
export function decide(slots: Slots, ctx: DecisionContext): Decision {
  // One question at most: once the user has answered, act with defaults, whatever they said.
  if (ctx.justAskedQuestion) return { action: "act", reason: "user answered the clarifying question; use defaults for the rest" };
  if (slots.contradiction) return { action: "ask", reason: `contradictory request: ${slots.contradiction}` };

  if (wantsUsuals(slots)) {
    // Offering the usual is a question too: nothing goes in the cart until the user says yes to it.
    const suggestion = ctx.usuals?.suggestion;
    if (suggestion) return { action: "ask", reason: `offer the usual from ${suggestion.restaurant_name}`, offersUsual: true };
    if (!namesFood(slots)) {
      // The dish type splits the menu more than any other slot; budget, ETA and rating have defaults.
      const why =
        ctx.usuals !== null && ctx.usuals.orders_considered > 0 ? "the usual can't be ordered now; " : slots.wants_usual ? "no past orders yet; " : "";
      return { action: "ask", reason: `${why}missing dish type` };
    }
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

