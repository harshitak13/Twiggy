"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GenieMessage } from "@/lib/chatMessage";
import { speakable } from "@/lib/speech";

// Voice for the chat, with the browser's Web Speech API. Audio goes to the browser's own speech
// service (Google's, in Chrome), never to our servers, and nothing here can place an order. A spoken "haan" becomes an ordinary chat message, so it goes through the
// same yes-gate (lib/confirmGate.ts) and server confirmation as a typed one (DECISIONS.md D32).

// Chrome and Edge only ship the prefixed webkitSpeechRecognition, and TypeScript's DOM types have no
// constructor for it, so this is the part of the API we use.
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// Support never changes while the page is open, so there is nothing to subscribe to. On the server
// (pre-rendering) the answer is "no", and the browser corrects it when it hydrates.
const noSubscription = () => () => {};
const useBrowserSupports = (check: () => boolean) => useSyncExternalStore(noSubscription, check, () => false);

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access was blocked. Allow it in the browser, or type instead.",
  "no-speech": "I didn't hear anything. Try again, or type instead.",
  "audio-capture": "No microphone found. Type instead.",
  network: "Voice input needs an internet connection. Type instead.",
};

/** Speech in: one utterance per press, in Indian English (which also catches most Hinglish). */
export function useVoiceInput(onFinal: (text: string) => void) {
  const supported = useBrowserSupports(() => recognitionConstructor() !== null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);

  // Stop listening if the chat goes away mid-sentence.
  useEffect(() => () => recognition.current?.abort(), []);

  function start() {
    const Ctor = recognitionConstructor();
    if (!Ctor || listening) return;
    // Genie must not hear its own voice: stop reading aloud before the mic opens.
    window.speechSynthesis?.cancel();
    const r = new Ctor();
    r.lang = "en-IN";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (event) => {
      let finalText = "";
      let partial = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) finalText += result[0]!.transcript;
        else partial += result[0]!.transcript;
      }
      setInterim(partial);
      if (finalText.trim() !== "") onFinal(finalText.trim());
    };
    r.onerror = (event) => setError(ERRORS[event.error] ?? `Voice input failed (${event.error}). Type instead.`);
    r.onend = () => {
      setListening(false);
      setInterim("");
    };
    recognition.current = r;
    setError(null);
    setListening(true);
    r.start();
  }

  return { supported, listening, interim, error, start, stop: () => recognition.current?.stop() };
}

/** Speech out: when on, each new reply from Genie is read once it has finished streaming. */
export function useReadAloud(messages: GenieMessage[], busy: boolean) {
  const supported = useBrowserSupports(() => "speechSynthesis" in window);
  const [enabled, setEnabled] = useState(false);
  // The last message read (or skipped), so a reply is never read twice.
  const doneId = useRef<string | null>(null);

  useEffect(() => {
    const last = messages.at(-1);
    if (!enabled || busy || !last || last.role !== "assistant" || doneId.current === last.id) return;
    doneId.current = last.id;
    const text = speakable(last);
    if (text === "") return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }, [messages, busy, enabled]);

  function toggle() {
    if (enabled) window.speechSynthesis.cancel();
    // Turning it on reads replies from now on, not the one already on screen.
    else doneId.current = messages.at(-1)?.id ?? null;
    setEnabled(!enabled);
  }

  return { supported, enabled, toggle };
}
