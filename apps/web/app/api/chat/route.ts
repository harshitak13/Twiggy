import { convertToModelMessages, createUIMessageStreamResponse, safeValidateUIMessages, streamText, toUIMessageStream } from "ai";
import { z } from "zod";
import { GenieMetadata, type GenieMessage } from "@/lib/chatMessage";
import { genieModel } from "@/lib/model";
import { getSession } from "@/lib/session";

// Day 3: a plain streamed reply, no tools yet. The agent (next step) will call the API's /mcp with
// the session's MCP token, the same tools the judges' LLM uses, with no private shortcuts.

export const maxDuration = 60;

const Body = z.object({ messages: z.array(z.unknown()).min(1).max(100) });

export async function POST(req: Request) {
  // Only logged-in users: otherwise this route is a free LLM proxy for anyone on the internet.
  if (!(await getSession())) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "bad_request" }, { status: 400 });
  // The browser sends the whole history: validate it like any other untrusted input.
  const messages = await safeValidateUIMessages<GenieMessage>({ messages: body.data.messages, metadataSchema: GenieMetadata.optional() });
  if (!messages.success) return Response.json({ error: "bad_request", message: messages.error.message }, { status: 400 });

  const result = streamText({
    model: genieModel(),
    instructions:
      "You are Genie, the food-ordering assistant for Twiggy, an Indian food delivery app. " +
      "Ordering tools are not connected yet: chat helpfully, keep replies short, and never claim to have searched, " +
      "added to a cart or placed an order.",
    messages: await convertToModelMessages(messages.data),
  });

  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) });
}
