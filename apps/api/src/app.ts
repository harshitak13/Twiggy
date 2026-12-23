import express from "express";
import type { Db } from "./db/client.js";
import { errorHandler } from "./http/errors.js";
import { requireUser } from "./auth/requireUser.js";
import { authRoutes } from "./routes/auth.routes.js";
import { evalRoutes } from "./routes/eval.routes.js";
import { profileRoutes } from "./routes/profile.routes.js";
import { tokenRoutes } from "./routes/tokens.routes.js";
import { cityRoutes, orderRoutes } from "./routes/misc.routes.js";
import { catalogRoutes } from "./routes/catalog.routes.js";

export type AppDeps = {
  db: Db;
  jwtSecret: string;
  // The clock used for opening hours. Injected so tests (and NOW_OVERRIDE) can fix the time.
  now: () => Date;
};

// The app is built separately from index.ts so tests can mount it on a random port with an
// in-memory database, without starting the real server.
export function createApp({ db, jwtSecret, now }: AppDeps) {
  const app = express();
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
  app.use("/api/orders", auth, orderRoutes(db));
  app.use("/api/restaurants", auth, catalogRoutes(db, now));

  app.use(errorHandler);
  return app;
}
