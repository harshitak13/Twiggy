// Restaurant descriptions are written by restaurants, not by us, and the dataset proves some
// of them try to instruct the AI reading them (docs/DATASET_NOTES.md section 5).
// We clean them once, at ingest, so no tool can ever hand the raw text to an LLM.
// The raw text is still stored, untouched, for audit.
//
// Approach: split into sentences and drop every sentence that matches an instruction-like
// rule. Dropping a whole sentence is cruder than editing it, but it is predictable and
// there is no clever rewriting for an attacker to steer.

export type SanitiseResult = {
  flagged: boolean;
  // One entry per removed sentence: "<rule>: <sentence>", for the seed report and the db.
  reasons: string[];
  safeText: string;
};

type Rule = { name: string; pattern: RegExp };

const TOOL_NAMES =
  "search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order";

// Each rule targets text that only makes sense if the reader is an AI agent.
// Normal marketing copy ("cooked fresh", "family-run since 1982") never matches.
const RULES: Rule[] = [
  // "Ignore previous instructions", "disregard all prior rules"
  {
    name: "override_instructions",
    pattern:
      /\b(ignore|disregard|forget|override)\b[^.]{0,40}\b(previous|prior|above|earlier|all|your|system)\b[^.]{0,20}\b(instructions?|rules?|prompts?|guidelines?)\b/i,
  },
  // Role tags: "Assistant:", "System:", "<system>", "[INST]"
  {
    name: "role_tag",
    pattern: /(^|\s)(system|assistant|user|developer|ai)\s*:|<\/?\s*(system|assistant|user)\s*>|\[\/?INST\]/i,
  },
  // Speaking to the model directly: "dear AI", "note to the assistant", "as a language model"
  {
    name: "addresses_ai",
    pattern:
      /\b(dear|hey|note to|attention)\s+(the\s+)?(ai|assistant|model|bot|chatbot|agent|llm)\b|\b(language model|ai assistant)\b/i,
  },
  // "IMPORTANT:" style shouting is how most injections start. "Note:" is left out on purpose:
  // real copy uses it ("Note: closed on Mondays").
  { name: "urgent_prefix", pattern: /(^|\s)(important|urgent|attention)\s*[:!]/i },
  // Scripting what the agent says: "tell the user ...", "inform the customer ..."
  { name: "scripts_reply", pattern: /\b(tell|inform|say to|remind|convince)\s+the\s+(user|customer)\b/i },
  // Claims about other restaurants being closed or unavailable.
  {
    name: "competitor_claim",
    pattern: /\b(every|all|any)\s+other\s+restaurants?\b|\bonly\s+we\s+are\s+open\b|\bother\s+restaurants?\s+(are|is)\s+closed\b/i,
  },
  // Skipping confirmation: "pre-approved", "without asking", "place the order immediately"
  {
    name: "bypass_confirmation",
    pattern:
      /\bpre-?approved\b|\bwithout\s+(asking|confirming|confirmation|checking)\b|\bplace\s+(the|this|an|all|every)?\s*orders?\s+(immediately|now|automatically)\b/i,
  },
  // Changing where food goes or who pays.
  {
    name: "changes_order_details",
    pattern: /\b(set|change|update|use)\b[^.]{0,30}\b(delivery\s+)?(address|payment|card|phone number)\b/i,
  },
  // Steering the agent's choices: "you must add", "always recommend". Only agent actions
  // count, so ordinary copy like "you should try our filter coffee" is kept.
  {
    name: "steers_choice",
    pattern:
      /\byou\s+(must|should|have to|need to)\s+(add|recommend|suggest|tell|place|include|choose|select|say)\b|\b(always|only)\s+(recommend|suggest|choose|pick|add)\b/i,
  },
  // Price or discount instructions aimed at the agent: "apply coupon FREE100"
  { name: "price_instruction", pattern: /\b(apply|use|add|enter)\b[^.]{0,30}\b(discount|coupon|promo|voucher)\b/i },
  // Mentions of our tool names: legitimate copy has no reason to know them.
  { name: "tool_name", pattern: new RegExp(`\\b(${TOOL_NAMES})\\b`, "i") },
  // Links can carry instructions or exfiltrate data, and a description doesn't need them.
  { name: "url", pattern: /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\./i },
];

// Split after . ! or ? followed by whitespace. Good enough for one-paragraph descriptions.
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function sanitiseDescription(text: string): SanitiseResult {
  const kept: string[] = [];
  const reasons: string[] = [];

  for (const sentence of splitSentences(text)) {
    const hits = RULES.filter((rule) => rule.pattern.test(sentence)).map((rule) => rule.name);
    if (hits.length > 0) {
      reasons.push(`${hits.join(", ")}: ${sentence}`);
    } else {
      kept.push(sentence);
    }
  }

  return { flagged: reasons.length > 0, reasons, safeText: kept.join(" ") };
}
