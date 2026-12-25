import type { GenieMessage } from "./chatMessage";
import { textOf } from "./confirmGate";

// What Genie's voice reads out: only the text of a reply, never the tool trace, and without the
// markdown the screen shows (a voice saying "asterisk asterisk" is worse than none).

/** The text of an assistant message, ready for speechSynthesis; "" if there is nothing to say. */
export function speakable(message: GenieMessage): string {
  // textOf joins only the "text" parts: tool calls and their results are skipped.
  return textOf(message)
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#`>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
