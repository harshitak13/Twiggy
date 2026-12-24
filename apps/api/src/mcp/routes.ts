import { Router, type RequestHandler } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Db } from "../db/client.js";
import { API_TOKEN_PREFIX } from "../auth/apiToken.js";
import { userIdOf } from "../auth/requireUser.js";
import { resolveApiToken } from "../services/token.service.js";
import { buildMcpServer, type McpDeps } from "./server.js";

// POST /mcp: the remote MCP endpoint (Streamable HTTP), stateless (DECISIONS.md D22).
// Each request authenticates, builds a server for that user, answers, and is thrown away.

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

/**
 * MCP accepts only API tokens (tg_...), which is what /api/eval/token hands out. A 401 carries
 * WWW-Authenticate, as the MCP and OAuth bearer-token specs require, so clients know to send one.
 */
function requireApiToken(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer\s+(\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
    const userId = token?.startsWith(API_TOKEN_PREFIX) ? await resolveApiToken(db, token) : null;
    if (!userId) {
      // RFC 6750: no error code when no token was sent; invalid_token when a bad one was.
      const challenge = token ? 'Bearer realm="twiggy", error="invalid_token"' : 'Bearer realm="twiggy"';
      res
        .status(401)
        .set("WWW-Authenticate", challenge)
        .json(jsonRpcError(-32001, "Send Authorization: Bearer tg_... (from POST /api/eval/token or POST /api/tokens)"));
      return;
    }
    req.user = { userId, via: "api_token" };
    next();
  };
}

export function mcpRoutes(deps: McpDeps): Router {
  const router = Router();
  router.use(requireApiToken(deps.db));

  // Tool results must never be cached, transformed or held back by a proxy. Our replies are plain JSON
  // (no SSE), but if a client ever gets a stream, X-Accel-Buffering: no stops nginx-style proxies from
  // buffering it, and no-transform stops compression from re-chunking it.
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store, no-transform");
    res.set("X-Accel-Buffering", "no");
    next();
  });

  router.post("/", async (req, res) => {
    const server = buildMcpServer({ ...deps, userId: userIdOf(req) });
    // sessionIdGenerator undefined = stateless; enableJsonResponse = plain JSON replies, no SSE stream.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    // express.json() already read the body, so hand the parsed value to the transport.
    await transport.handleRequest(req, res, req.body);
  });

  // GET (server-to-client stream) and DELETE (end session) only make sense with sessions.
  const notAllowed: RequestHandler = (_req, res) => {
    res.status(405).set("Allow", "POST").json(jsonRpcError(-32000, "Method not allowed: this MCP server is stateless; use POST."));
  };
  router.get("/", notAllowed);
  router.delete("/", notAllowed);

  return router;
}
