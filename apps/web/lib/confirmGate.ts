import { PreviewOutput } from "@twiggy/shared";
import type { GenieMessage } from "./chatMessage";
import { readToolResult } from "./toolResult";

// Genie's own confirmation gate, in code (DECISIONS.md D27). It sits in front of place_order: the
// model can't place an order unless the user said yes AFTER seeing a preview, and for a total above
// ₹2000 (or over budget) only after Genie stated the amount. The server's signed confirmation id
// (D18) is the second, independent layer; this one also protects against the model inventing a yes.

export type GateState =
  | { stage: "BROWSING" }
  | {
      stage: "PREVIEWED";
      confirmationId: string;
      total: number;
      budget: number | null;
      highValueThreshold: number;
      needsHighValueAck: boolean;
      needsOverBudgetAck: boolean;
      // False for a preview made during the current turn: the user hasn't seen it yet.
      shownToUser: boolean;
    }
  | { stage: "PLACED"; orderId: string };

// Tools that change the cart: after one, an earlier preview is stale (the server agrees, D18).
const CART_EDITS = new Set(["add_to_cart", "update_cart_item"]);

/** Applies one successful tool result to the state. */
export function nextState(state: GateState, toolName: string, data: Record<string, unknown> | null, shownToUser: boolean): GateState {
  if (toolName === "preview_order") {
    const preview = PreviewOutput.safeParse(data);
    if (!preview.success) return state;
    const { summary } = preview.data;
    return {
      stage: "PREVIEWED",
      confirmationId: preview.data.confirmation_id,
      total: summary.total,
      budget: summary.budget,
      highValueThreshold: summary.high_value_threshold,
      needsHighValueAck: preview.data.requires_high_value_ack,
      needsOverBudgetAck: preview.data.requires_over_budget_ack,
      shownToUser,
    };
  }
  if (toolName === "place_order") return { stage: "PLACED", orderId: String(data?.order_id ?? "") };
  if (CART_EDITS.has(toolName)) return { stage: "BROWSING" };
  return state;
}

/** The state at the start of a turn, replayed from the conversation's successful tool results. */
export function conversationState(messages: GenieMessage[]): GateState {
  let state: GateState = { stage: "BROWSING" };
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool" || part.state !== "output-available") continue;
      const outcome = readToolResult(part.output);
      // Every tool result in the history came before the latest user message, so the user saw it.
      if (outcome.status === "ok") state = nextState(state, part.toolName, outcome.data, true);
    }
  }
  return state;
}

export const textOf = (message: GenieMessage | undefined): string =>
  (message?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();

/** The latest user message, and Genie's message just before it (what the user was answering). */
export function lastExchange(messages: GenieMessage[]): { userText: string; assistantText: string } {
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  const before = messages.slice(0, Math.max(lastUser, 0)).findLast((m) => m.role === "assistant");
  return { userText: textOf(messages[lastUser]), assistantText: textOf(before) };
}

// "yes", "haan", "ok order", "place it", ... at the start of a short reply. A reply that also says
// "no", "but", "change" etc. is never a yes: "yes but make it two" is an edit, not a confirmation.
// The Hinglish words are the same list: lekin/par/magar = but, ruko = wait, badal = change,
// hata = remove, aur = and/more, kam = less, sasta = cheaper, rehne do = leave it.
const YES =
  /^(yes|yeah|yep|yup|y|haan|han|haa|haanji|ha|ji|hanji|ok|okay|okk|sure|confirm(ed)?|go ahead|do it|place it|place the order|ok order|order it|order kar do|kar do|kardo|kar dijiye|theek hai|thik hai|theek h|chalo|done|correct|perfect|bilkul|pakka)\b/i;
const NOT_YES =
  /\b(no|nope|nahi|nahin|mat|don'?t|do not|wait|but|change|cancel|instead|actually|remove|add|swap|cheaper|less|more|stop|hold|lekin|par|magar|ruko|ruk|rukiye|badal|badlo|hata|hatao|aur|kam|sasta|saste|rehne)\b/i;
// The same words in Devanagari, which speech recognition sometimes writes. JavaScript's \b only
// knows Latin letters, so the end of a word is spelled out: a space, punctuation or the end.
const YES_HI = /^(हाँ|हां|हा|जी|ठीक है|कर दो|बिल्कुल)(?=$|[\s,.!।])/u;
const NOT_YES_HI = /(नहीं|नही|मत|लेकिन|पर|मगर|रुको|बदल|हटा|और|कम|सस्ता)/u;

/** Regex first: "yes" / "no" / "unclear". Only "unclear" replies go to the LLM classifier. */
export function classifyReply(text: string): "yes" | "no" | "unclear" {
  const t = text.trim().replace(/[.!।🙏👍]+$/u, "");
  if (NOT_YES.test(t) || NOT_YES_HI.test(t)) return "no";
  if ((YES.test(t) || YES_HI.test(t)) && t.split(/\s+/).length <= 8) return "yes";
  return t.length === 0 ? "no" : "unclear";
}

/** True if the text states this rupee amount, with or without "₹" and thousands commas. */
export function mentionsAmount(text: string, amount: number): boolean {
  const plain = text.replace(/(\d),(?=\d)/g, "$1");
  return new RegExp(`(^|[^\\d])${amount}([^\\d]|$)`).test(plain);
}

export type PlaceDecision =
  | { allow: true; args: { confirmation_id: string; acknowledge_high_value: boolean; acknowledge_over_budget: boolean } }
  | { allow: false; code: string; message: string; next_step: string };

/**
 * May place_order run now? `userSaidYes` is the classifier's verdict on the latest user message.
 * When allowed, the arguments come from the gate, not the model: the model can neither swap in
 * another confirmation id nor set an acknowledgement the user never gave.
 */
export function checkPlace(state: GateState, userSaidYes: boolean, assistantText: string): PlaceDecision {
  if (state.stage !== "PREVIEWED") {
    return refusal("PREVIEW_REQUIRED", "There is no current preview of this cart.", "Call preview_order, show the user the summary, and wait for their yes.");
  }
  if (!state.shownToUser || !userSaidYes) {
    return refusal(
      "USER_YES_REQUIRED",
      "The user has not said yes to this preview.",
      "Show the user the preview (items, total, delivery address) and ask them to confirm. Call place_order only after they say yes.",
    );
  }
  const needsAmount = state.needsHighValueAck || state.needsOverBudgetAck;
  const limit = state.needsHighValueAck ? state.highValueThreshold : state.budget;
  if (needsAmount && !(mentionsAmount(assistantText, state.total) && limit !== null && mentionsAmount(assistantText, limit))) {
    const why = state.needsHighValueAck ? `above ₹${state.highValueThreshold}` : `over the user's ₹${state.budget} budget`;
    return refusal(
      "AMOUNT_CONFIRMATION_REQUIRED",
      `The total ₹${state.total} is ${why}; the user must confirm that amount.`,
      `Ask exactly: "This is ₹${state.total}, ${why}. Confirm?" and call place_order only after they say yes.`,
    );
  }
  return {
    allow: true,
    args: {
      confirmation_id: state.confirmationId,
      acknowledge_high_value: state.needsHighValueAck,
      acknowledge_over_budget: state.needsOverBudgetAck,
    },
  };
}

function refusal(code: string, message: string, next_step: string): PlaceDecision {
  return { allow: false, code, message, next_step };
}
