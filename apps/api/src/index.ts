import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";

const config = loadConfig();
const { db, pool } = createDb();

const server = createApp({
  db,
  jwtSecret: config.jwtSecret,
  confirmationSecret: config.confirmationSecret,
  now: config.now,
  simSpeedup: config.simSpeedup,
  trustProxy: config.trustProxy,
  corsOrigins: config.corsOrigins,
}).listen(config.port, () => {
  console.log(`api listening on port ${config.port}`);
});

// A load balancer reuses idle connections to us. If Node closes one first (its default is 5 s), the
// balancer can send a request into a closing socket and answer 502. Keep ours open longer than the
// proxies' idle timeouts (about 60 s), and allow headers to arrive for a little longer than that.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

// The platform sends SIGTERM on every deploy and restart: finish in-flight requests, then close the
// database pool, instead of cutting orders off mid-transaction.
process.on("SIGTERM", () => {
  console.log("SIGTERM: closing");
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
  // Don't hang forever on a stuck connection.
  setTimeout(() => process.exit(1), 10_000).unref();
});
