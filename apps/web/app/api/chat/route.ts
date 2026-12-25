import { createUIMessageStreamResponse, safeValidateUIMessages, type UIMessageChunk } from "ai";
import { z } from "zod";
import { runGenieTurn } from "@/lib/agent";
import { GenieMetadata, type GenieMessage } from "@/lib/chatMessage";
import { config } from "@/lib/config";
import { fallbackModel, primaryModel } from "@/lib/model";
import { getSession } from "@/lib/session";

export const maxDuration = 60;

const Body = z.object({ messages: z.array(z.unknown()).min(1).max(100) });

export async function POST(req: Request) {
  // Only logged-in users: otherwise this route is a free LLM proxy for anyone on the internet.
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "bad_request" }, { status: 400 });
  // The browser sends the whole history: validate it like any other untrusted input.
  const messages = await safeValidateUIMessages<GenieMessage>({ messages: body.data.messages, metadataSchema: GenieMetadata.optional() });
  if (!messages.success) return Response.json({ error: "bad_request", message: messages.error.message }, { status: 400 });

  // The one place Genie reads the real clock (for the meal-time hint in the prompt).
  const turn = { messages: messages.data, mcpUrl: `${config().API_BASE_URL}/mcp`, mcpToken: session.mcpToken, now: new Date() };
  let stream: ReadableStream<UIMessageChunk>;
  try {
    stream = await runGenieTurn({ ...turn, model: primaryModel() });
  } catch (error) {
    // Failures before the reply starts (the slot extraction call, MCP connect) get one retry on
    // the fallback model. A failure mid-stream reaches the UI as an error message instead.
    console.error("Genie primary model failed, retrying with fallback:", error);
    try {
      stream = await runGenieTurn({ ...turn, model: fallbackModel() });
    } catch (fallbackError) {
      console.error("Genie fallback failed too:", fallbackError);
      return Response.json({ error: "genie_unavailable", message: "Genie can't reach its tools or model right now." }, { status: 503 });
    }
  }
  return createUIMessageStreamResponse({ stream });
}
