import type { RequestHandler } from "express";

// Fixed-window limiter kept in memory: enough to stop password guessing on one instance.
// It resets on restart and isn't shared between instances; a hosted deploy with several
// instances would need Redis. Each call creates its own counter, so routes don't share limits.
export function rateLimit(options: { limit: number; windowMs: number; now?: () => number }): RequestHandler {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { startedAt: number; count: number }>();

  return (req, res, next) => {
    const key = req.ip ?? "unknown";
    const t = now();
    let entry = windows.get(key);
    if (!entry || t - entry.startedAt >= options.windowMs) {
      entry = { startedAt: t, count: 0 };
      windows.set(key, entry);
    }
    entry.count += 1;

    if (entry.count > options.limit) {
      const retryAfterSeconds = Math.ceil((entry.startedAt + options.windowMs - t) / 1000);
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: "rate_limited", message: "Too many requests, try again later" });
      return;
    }

    // Drop expired windows now and then so the map can't grow forever.
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (t - w.startedAt >= options.windowMs) windows.delete(k);
    }
    next();
  };
}
