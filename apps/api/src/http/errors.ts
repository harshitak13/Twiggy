import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import type { ErrorCode } from "@twiggy/shared";

// Thrown by services for expected failures. The error handler turns it into JSON, so services
// never touch `res` and stay testable without HTTP.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

// "Not yours" and "doesn't exist" give the same 404, so ids can't be probed (see requireUser).
export const notFound = (what: string) => new HttpError(404, "not_found", `${what} not found`);

/**
 * A business-rule refusal with a code from packages/shared (ErrorCode). 400 when the request
 * itself is unusable (no or bad confirmation id); 409 when a valid request conflicts with the
 * rules or the current state. Clients should branch on `error` (the code), not the status.
 */
export function refuse(code: ErrorCode, message: string, details?: Record<string, unknown>): HttpError {
  const status = code === "CONFIRMATION_REQUIRED" || code === "CONFIRMATION_INVALID" ? 400 : 409;
  return new HttpError(status, code, message, details);
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.code, message: error.message, ...error.details });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: "invalid_request",
      message: "Request body is invalid",
      issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
    return;
  }
  // express.json() throws this for malformed JSON bodies.
  if (error instanceof SyntaxError) {
    res.status(400).json({ error: "invalid_json", message: "Body is not valid JSON" });
    return;
  }
  // express.json() rejects bodies over its limit before auth runs, so anyone can send one: it's
  // the client's mistake (413), not a crash to log (docs/REDTEAM.md).
  if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
    res.status(413).json({ error: "payload_too_large", message: "Request body is over 100kb" });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "internal", message: "Something went wrong" });
};
