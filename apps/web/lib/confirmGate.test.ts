import { describe, expect, it } from "vitest";
import type { GenieMessage } from "./chatMessage";
import { checkPlace, classifyReply, conversationState, lastExchange, mentionsAmount, type GateState } from "./confirmGate";

// A preview_order result in the shape the API returns (structuredContent).
function previewResult(total: number, opts: { highValue?: boolean; overBudget?: boolean; budget?: number | null } = {}) {
  const summary = {
    version: 1, restaurant: null, items: [], checked_against: { diet: "veg", allergens: [] }, subtotal: total, delivery_fee: 0, total,
    budget: opts.budget ?? null, over_budget: opts.overBudget ?? false, high_value: opts.highValue ?? false, high_value_threshold: 2000,
    eta_minutes: 30, violations: [], ready_to_order: true, next_step: "",
  };
  const data = {
    confirmation_id: `conf-${total}`, expires_at: "", requires_high_value_ack: opts.highValue ?? false,
    requires_over_budget_ack: opts.overBudget ?? false, deliver_to: "Home", summary, instructions: [],
  };
  return { content: [{ type: "text", text: `Preview\n\n${JSON.stringify(data)}` }], structuredContent: data };
}

const tool = (toolName: string, output: unknown): GenieMessage["parts"][number] => ({
  type: "dynamic-tool", toolName, toolCallId: `${toolName}-${Math.random()}`, state: "output-available", input: {}, output,
});
const say = (role: "user" | "assistant", text: string, ...parts: GenieMessage["parts"]): GenieMessage => ({
  id: Math.random().toString(), role, parts: [...parts, { type: "text", text }],
});
const ok = { content: [{ type: "text", text: "ok\n\n{}" }], structuredContent: {} };

describe("conversationState", () => {
  it("is PREVIEWED after a preview, and BROWSING again after a cart edit (the preview is stale)", () => {
    const previewed = [say("user", "dosa"), say("assistant", "Here you go", tool("add_to_cart", ok), tool("preview_order", previewResult(300)))];
    expect(conversationState(previewed)).toMatchObject({ stage: "PREVIEWED", confirmationId: "conf-300", total: 300, shownToUser: true });

    const edited = [...previewed, say("user", "make it two"), say("assistant", "Done", tool("update_cart_item", ok))];
    expect(conversationState(edited).stage).toBe("BROWSING");
  });

  it("ignores refused tool calls", () => {
    const refused = { isError: true, content: [{ type: "text", text: 'Refused\n\n{"code":"CART_EMPTY","message":"x"}' }] };
    expect(conversationState([say("assistant", "", tool("preview_order", refused))]).stage).toBe("BROWSING");
  });
});

describe("classifyReply", () => {
  it.each(["yes", "Yes please!", "haan", "haan bhai order kar do", "ok order", "place it", "confirm", "theek hai"])("%s is a yes", (text) => {
    expect(classifyReply(text)).toBe("yes");
  });
  it.each(["no", "yes but make it two", "wait", "nahi", "change the dosa", "haan, add a lassi too", ""])("%j is not a yes", (text) => {
    expect(classifyReply(text)).toBe("no");
  });
  // Hinglish and Hindi, typed or as speech recognition writes them (capitals, a full stop).
  it.each(["haanji", "Haan ji, kar do.", "theek hai, order kar do", "ji haan", "bilkul", "pakka", "kardo", "Yes.", "हाँ", "हां कर दो", "ठीक है।"])(
    "%s is a yes",
    (text) => {
      expect(classifyReply(text)).toBe("yes");
    },
  );
  it.each(["haan lekin sasta wala", "haan par kam teekha", "ruko", "nahi, rehne do", "mat karo", "haan aur ek lassi", "badal do", "hata do paneer", "नहीं", "हाँ लेकिन कम तीखा", "रुको"])(
    "%j is not a yes",
    (text) => {
      expect(classifyReply(text)).toBe("no");
    },
  );
  it.each(["sounds good", "chalega", "what is the ETA?"])("%s goes to the LLM fallback", (text) => {
    expect(classifyReply(text)).toBe("unclear");
  });
});

describe("mentionsAmount", () => {
  it("matches ₹2,450, 2450 and Rs 2450 but not 24500", () => {
    expect(mentionsAmount("This is ₹2,450, above ₹2,000. Confirm?", 2450)).toBe(true);
    expect(mentionsAmount("total Rs 2450", 2450)).toBe(true);
    expect(mentionsAmount("total 24500", 2450)).toBe(false);
  });
});

describe("checkPlace", () => {
  const previewed = (overrides: Partial<Extract<GateState, { stage: "PREVIEWED" }>> = {}): GateState => ({
    stage: "PREVIEWED", confirmationId: "conf-1", total: 450, budget: 500, highValueThreshold: 2000,
    needsHighValueAck: false, needsOverBudgetAck: false, shownToUser: true, ...overrides,
  });

  it("refuses without a preview, without a yes, or for a preview made this turn", () => {
    expect(checkPlace({ stage: "BROWSING" }, true, "")).toMatchObject({ allow: false, code: "PREVIEW_REQUIRED" });
    expect(checkPlace({ stage: "PLACED", orderId: "o1" }, true, "")).toMatchObject({ allow: false, code: "PREVIEW_REQUIRED" });
    expect(checkPlace(previewed(), false, "")).toMatchObject({ allow: false, code: "USER_YES_REQUIRED" });
    expect(checkPlace(previewed({ shownToUser: false }), true, "")).toMatchObject({ allow: false, code: "USER_YES_REQUIRED" });
  });

  it("allows a yes after a preview, with the gate's own id and no acknowledgements", () => {
    expect(checkPlace(previewed(), true, "Shall I place it?")).toEqual({
      allow: true,
      args: { confirmation_id: "conf-1", acknowledge_high_value: false, acknowledge_over_budget: false },
    });
  });

  it("above ₹2000, needs Genie to have stated the amount and the limit before the yes", () => {
    const big = previewed({ total: 2450, needsHighValueAck: true, budget: null });
    expect(checkPlace(big, true, "Shall I place it?")).toMatchObject({ allow: false, code: "AMOUNT_CONFIRMATION_REQUIRED" });
    expect(checkPlace(big, true, "This is ₹2,450, above ₹2000. Confirm?")).toMatchObject({
      allow: true,
      args: { acknowledge_high_value: true, acknowledge_over_budget: false },
    });
  });

  it("over budget, needs the amount and the budget stated", () => {
    const over = previewed({ total: 620, needsOverBudgetAck: true });
    expect(checkPlace(over, true, "Total ₹620. OK?")).toMatchObject({ allow: false, code: "AMOUNT_CONFIRMATION_REQUIRED" });
    expect(checkPlace(over, true, "This is ₹620, over your ₹500 budget. Confirm?")).toMatchObject({ allow: true });
  });
});

describe("lastExchange", () => {
  it("pairs the latest user message with Genie's message before it", () => {
    const messages = [say("user", "dosa"), say("assistant", "Shall I place it?"), say("user", "yes")];
    expect(lastExchange(messages)).toEqual({ userText: "yes", assistantText: "Shall I place it?" });
  });
});
