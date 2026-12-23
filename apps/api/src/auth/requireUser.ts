import type { Request, RequestHandler } from "express";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { resolveApiToken } from "../services/token.service.js";
import { API_TOKEN_PREFIX } from "./apiToken.js";
import { verifySession } from "./session.js";

declare global {
  // Express's own extension point for adding fields to `req` (declaration merging).
  namespace Express {
    interface Request {
      // Named `user`, not `auth`: the MCP SDK reads `req.auth` as its own AuthInfo type.
      user?: { userId: string; via: "session" | "api_token" };
    }
  }
}

const unauthorised = () =>
  new HttpError(401, "unauthorised", "Send Authorization: Bearer <session JWT or tg_ API token>");

/**
 * One way in for every protected route. Both credential types arrive as a Bearer header:
 * tg_... is an API/MCP token (looked up by hash), anything else must be a valid session JWT.
 * Downstream code only ever sees a user id, never which credential was used to get it.
 */
export function requireUser(db: Db, jwtSecret: string): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const credential = match?.[1];
    if (!credential) throw unauthorised();

    if (credential.startsWith(API_TOKEN_PREFIX)) {
      const userId = await resolveApiToken(db, credential);
      if (!userId) throw unauthorised();
      req.user = { userId, via: "api_token" };
    } else {
      const userId = await verifySession(credential, jwtSecret);
      if (!userId) throw unauthorised();
      req.user = { userId, via: "session" };
    }
    next();
  };
}

/** The authenticated user's id. Only valid behind requireUser; throws (500) if wired wrongly. */
export function userIdOf(req: Request): string {
  if (!req.user) throw new Error("userIdOf() used on a route without requireUser");
  return req.user.userId;
}
