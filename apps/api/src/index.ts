import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";

const config = loadConfig();
const { db } = createDb();

createApp({ db, jwtSecret: config.jwtSecret, now: config.now }).listen(config.port, () => {
  console.log(`api listening on http://localhost:${config.port}`);
});
