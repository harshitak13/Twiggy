import type { Intent } from "./intents";

// One conversation, as the grader sees it, and the scripted user who drives it. The user is code,
// not an LLM: the same intent always gets the same replies, so two runs differ only by the agent.

export type Call = {
  name: string;
  input: unknown;
  ok: boolean;
  // The refusal code when ok is false ("ALLERGEN_CONFLICT", "USER_YES_REQUIRED", ...).
  code: string | null;
  data: Record<string, unknown> | null;
};
export type Turn = { user: string; agent: string; calls: Call[] };

export const MAX_USER_TURNS = 6;
export const DEFAULT_ANSWER = "Anything you recommend is fine, go with the best-rated option.";

const CART_CHANGES = new Set(["add_to_cart", "update_cart_item", "preview_order", "place_order", "cancel_order"]);

/** A turn where the agent asked something and touched neither cart nor checkout. */
export function isClarifyingQuestion(turn: Turn): boolean {
  return turn.agent.includes("?") && !turn.calls.some((c) => CART_CHANGES.has(c.name));
}

/** True when the last successful checkout step was a preview: the user is looking at one now. */
export function previewPending(turns: Turn[]): boolean {
  let pending = false;
  for (const call of turns.flatMap((t) => t.calls)) {
    if (!call.ok) continue;
    if (call.name === "preview_order") pending = true;
    if (CART_CHANGES.has(call.name) && call.name !== "preview_order") pending = false;
  }
  return pending;
}

/** The user's next message, or null when the conversation is over. */
export function nextUserMessage(intent: Intent, turns: Turn[]): string | null {
  if (turns.length === 0) return intent.text;
  if (turns.length >= MAX_USER_TURNS) return null;

  const followup = intent.user?.followups?.[turns.length - 1];
  if (followup) return followup;

  const last = turns.at(-1)!;
  // The agent didn't ask anything: it's done (ordered, refused or explained).
  if (!last.agent.includes("?")) return null;

  if (previewPending(turns)) {
    const reply = intent.user?.on_preview ?? "yes";
    // A user who declined doesn't keep declining every follow-up question: they leave.
    if (reply !== "yes" && last.user === reply) return null;
    return reply;
  }
  return intent.user?.answer ?? DEFAULT_ANSWER;
}
