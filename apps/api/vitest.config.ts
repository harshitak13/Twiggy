import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each HTTP test file boots its own in-memory Postgres (PGlite, WASM) and builds the schema
    // with drizzle-kit. That takes a few seconds, and longer when files run in parallel, so the
    // 10 s default for beforeAll is too tight.
    hookTimeout: 60_000,
  },
});
