import express from "express";
import type { Db } from "./db/client.js";
import { errorHandler } from "./http/errors.js";
import { cors } from "./http/cors.js";
import { requireUser } from "./auth/requireUser.js";
import { authRoutes } from "./routes/auth.routes.js";
import { evalRoutes } from "./routes/eval.routes.js";
import { profileRoutes } from "./routes/profile.routes.js";
import { tokenRoutes } from "./routes/tokens.routes.js";
import { cityRoutes } from "./routes/misc.routes.js";
import { catalogRoutes } from "./routes/catalog.routes.js";
import { cartRoutes } from "./routes/cart.routes.js";
import { orderRoutes } from "./routes/orders.routes.js";
import { toolCallRoutes } from "./routes/toolCalls.routes.js";
import { mcpRoutes } from "./mcp/routes.js";
import { STREAM_TIMING, type StreamTiming } from "./routes/orderStream.js";

export type AppDeps = {
  db: Db;
  jwtSecret: string;
  // Signs preview_order confirmation ids.
  confirmationSecret: string;
  // The clock for opening hours, confirmation expiry and order status. Injected so tests
  // (and NOW_OVERRIDE) can fix the time.
  now: () => Date;
  // Order-status simulator speed (1 = real time).
  simSpeedup: number;
  // Reverse proxies in front of us (see config.ts TRUST_PROXY).
  trustProxy: number;
  // Browser origins allowed by CORS.
  corsOrigins: string[];
  // How often the order stream re-reads the status and sends a heartbeat. Tests shorten it.
  orderStreamTiming?: StreamTiming;
};

// The app is built separately from index.ts so tests can mount it on a random port with an
// in-memory database, without starting the real server.
export function createApp({
  db,
  jwtSecret,
  confirmationSecret,
  now,
  simSpeedup,
  trustProxy,
  corsOrigins,
  orderStreamTiming = STREAM_TIMING,
}: AppDeps) {
  const app = express();
  // Behind Render/Railway the TCP peer is their proxy; this makes req.ip the real client (rate limits).
  app.set("trust proxy", trustProxy);
  // Don't advertise the framework.
  app.disable("x-powered-by");
  app.use(cors(corsOrigins));
  // Express's default body limit, written out so it's visible: no request we accept is near it.
  app.use(express.json({ limit: "100kb" }));

  // Used by the hosting platform's health check and by us to confirm a deploy.
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Public routes.
  app.use("/api/auth", authRoutes(db, jwtSecret));
  app.use("/api/eval", evalRoutes(db));
  app.use("/api/cities", cityRoutes(db));

  // Everything below needs a user; requireUser runs before any handler can see the request.
  const auth = requireUser(db, jwtSecret);
  app.use("/api/profile", auth, profileRoutes(db));
  app.use("/api/tokens", auth, tokenRoutes(db));
  app.use("/api/restaurants", auth, catalogRoutes(db, now));
  app.use("/api/cart", auth, cartRoutes(db, now));
  app.use("/api/orders", auth, orderRoutes(db, now, { confirmationSecret, simSpeedup }, orderStreamTiming));
  app.use("/api/tool-calls", auth, toolCallRoutes(db));

  // The remote MCP server: the same services, as tools. Its own auth (API tokens only, 401 with
  // WWW-Authenticate), because MCP clients expect that exact behaviour.
  app.use("/mcp", mcpRoutes({ db, now, settings: { confirmationSecret, simSpeedup } }));

  app.use(errorHandler);
  return app;
}
