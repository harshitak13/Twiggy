import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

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
  console.error(error);
  res.status(500).json({ error: "internal", message: "Something went wrong" });
};
