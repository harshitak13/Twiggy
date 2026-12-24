import "server-only";
import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { config } from "./config";

/** GENIE_MODEL is "provider:model-id", so switching provider is an env change, not a code change. */
export function genieModel(): LanguageModel {
  const [provider, ...rest] = config().GENIE_MODEL.split(":");
  const modelId = rest.join(":"); // Groq ids can contain ":" in principle; keep everything after the first
  return provider === "groq" ? groq(modelId) : google(modelId);
}
