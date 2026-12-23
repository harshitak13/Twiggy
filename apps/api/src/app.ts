import express from "express";

// The app is built separately from index.ts so tests can mount it on a
// random port without starting the real server.
export function createApp() {
  const app = express();
  app.use(express.json());

  // Used by the hosting platform's health check and by us to confirm a deploy.
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  return app;
}
