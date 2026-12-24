import "server-only";
import { z } from "zod";

// Server-side settings for the web app, validated on first use. Nothing here reaches the browser:
// none of these names start with NEXT_PUBLIC_.
const Env = z.object({
  // Where the Twiggy API (and its /mcp endpoint) runs.
  API_BASE_URL: z.url(),
  // Encrypts the session cookie (it holds the user's API session and MCP token).
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  // "provider:model". Gemini by default; Groq is the fallback if Gemini misbehaves.
  GENIE_MODEL: z.string().regex(/^(google|groq):.+$/).default("google:gemini-3.5-flash"),
  GENIE_FALLBACK_MODEL: z.string().regex(/^(google|groq):.+$/).default("groq:openai/gpt-oss-120b"),
});

export type WebConfig = z.infer<typeof Env>;

let cached: WebConfig | undefined;
export function config(): WebConfig {
  cached ??= Env.parse(process.env);
  return cached;
}
