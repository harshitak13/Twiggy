import type { RequestHandler } from "express";

// CORS for the browser origins we list (the Genie web app). Written out instead of pulled in as a
// package because the rules are short and worth being able to read:
// - Only listed origins get Access-Control-Allow-Origin; everyone else is refused by their browser.
// - No Allow-Credentials: we authenticate with a Bearer header, never cookies (DECISIONS.md D7).
// - Server-to-server callers (MCP clients, Next.js route handlers, curl) send no Origin and are
//   unaffected: CORS only constrains browsers.

const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
// Authorization for our tokens; the Mcp-* headers for MCP clients running in a browser.
const ALLOWED_HEADERS = "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID";
const EXPOSED_HEADERS = "WWW-Authenticate, Retry-After, Mcp-Session-Id";

export function cors(allowedOrigins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.get("origin");
    const allowed = origin !== undefined && allowedOrigins.includes(origin);
    // The response differs by Origin, so caches must not serve one origin's answer to another.
    res.vary("Origin");

    if (allowed) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Expose-Headers", EXPOSED_HEADERS);
    }
    if (req.method === "OPTIONS") {
      // A preflight: say what's allowed (if the origin is) and stop; no route handles OPTIONS.
      if (allowed) {
        res.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
        res.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
        res.set("Access-Control-Max-Age", "600");
      }
      res.status(204).end();
      return;
    }
    next();
  };
}
