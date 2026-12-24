import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

/** "provider:model-id" -> a model, so switching provider is an env change, not a code change. */
export function modelFrom(spec: string): LanguageModel {
  const [provider, ...rest] = spec.split(":");
  const modelId = rest.join(":");
  return provider === "groq" ? groq(modelId) : google(modelId);
}
