// Which language Genie replies in, decided in code from the user's LATEST message (DECISIONS.md D32).
// "Mirror the user's language" alone in the prompt wasn't reliable on a small model: it would answer
// "kuch teekha chahiye" in English, or an English user with "aapka order". Naming the language for
// each turn is something the model does follow.

export type ReplyLanguage = "english" | "hinglish" | "hindi";

// Common Hindi words written in Roman script. Words that are also English ("do", "me", "to", "hi",
// "main", "par") are left out, so an English sentence never counts as Hinglish.
const HINGLISH_WORDS = new Set(
  (
    "haan haanji hanji nahi nahin kuch chahiye chahie bhai yaar teekha tikha sasta saste jaldi karo kardo " +
    "dena dijiye hai hain mujhe humein khana khaana accha acha theek thik aur wala wali andar tak kya kaise " +
    "bhej bhejo bilkul pakka ke ka ki mein se abhi mat rehne chalega thoda bahut kam ekdum mirchi kitna " +
    "kab aaj raat subah dopahar shaam"
  ).split(" "),
);

const DEVANAGARI = /[\u0900-\u097F]/;

export function replyLanguage(text: string): ReplyLanguage {
  if (DEVANAGARI.test(text)) return "hindi";
  const words = text.toLowerCase().split(/[^a-z]+/);
  return words.some((word) => HINGLISH_WORDS.has(word)) ? "hinglish" : "english";
}

/** The instruction for the prompt. */
export function languageRule(language: ReplyLanguage): string {
  if (language === "hinglish") {
    return (
      "The user writes Hinglish. Reply in Hinglish: Hindi in Roman script mixed with English, as the user does " +
      '(e.g. "Mil gaya! Paneer Tikka, ₹280, 35 min mein. Order kar doon?"). Keep dish and restaurant names as they are.'
    );
  }
  if (language === "hindi") return "The user writes Hindi. Reply in Hindi (Devanagari); keep dish names, restaurant names and prices as they are.";
  return "The user writes English. Reply in plain English, with no Hindi words.";
}
