import { Router } from "express";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { listToolCalls } from "../services/toolCall.service.js";

// GET /api/tool-calls: your own MCP tool calls, with result codes and durations (evals/run.ts).
export function toolCallRoutes(db: Db): Router {
  const router = Router();
  router.get("/", async (req, res) => {
    res.json(await listToolCalls(db, userIdOf(req)));
  });
  return router;
}
