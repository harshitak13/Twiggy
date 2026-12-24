import { expect, test } from "vitest";
import { loadConfig } from "./config.js";

const base = { JWT_SECRET: "j".repeat(32), CONFIRMATION_SECRET: "c".repeat(32) };

test("defaults suit local development", () => {
  const config = loadConfig(base);
  expect(config).toMatchObject({ port: 4000, simSpeedup: 1, trustProxy: 0, corsOrigins: [] });
});

test("production settings parse: PORT from the platform, one proxy, a list of origins", () => {
  const config = loadConfig({
    ...base,
    PORT: "10000",
    TRUST_PROXY: "1",
    CORS_ORIGINS: "https://genie.example.app, http://localhost:3000",
  });
  expect(config).toMatchObject({ port: 10000, trustProxy: 1, corsOrigins: ["https://genie.example.app", "http://localhost:3000"] });
});

test("a missing or short secret, or an origin with a path, stops start-up", () => {
  expect(() => loadConfig({ JWT_SECRET: base.JWT_SECRET })).toThrow(/CONFIRMATION_SECRET/);
  expect(() => loadConfig({ ...base, CONFIRMATION_SECRET: "change-me" })).toThrow(/at least 32/);
  expect(() => loadConfig({ ...base, CORS_ORIGINS: "https://genie.example.app/" })).toThrow(/no path/);
});
