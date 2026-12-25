import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { toolCalls } from "../db/schema.js";

// The user's own MCP tool-call log (written by mcp/result.ts runTool), oldest first. Evals read it
// to count what an agent actually did; it's per user like everything else (D11).
const LIMIT = 500;

export async function listToolCalls(db: Db, userId: string) {
  const rows = await db
    .select({ tool: toolCalls.tool, resultCode: toolCalls.resultCode, durationMs: toolCalls.durationMs, createdAt: toolCalls.createdAt })
    .from(toolCalls)
    .where(eq(toolCalls.userId, userId))
    .orderBy(asc(toolCalls.createdAt))
    .limit(LIMIT);
  return {
    calls: rows.map((row) => ({
      tool: row.tool,
      result_code: row.resultCode,
      duration_ms: row.durationMs,
      at: row.createdAt.toISOString(),
    })),
  };
}
