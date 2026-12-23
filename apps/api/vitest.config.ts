import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each HTTP test file boots its own in-memory Postgres (PGlite, WASM) and builds the schema
    // with drizzle-kit. That takes a few seconds, and longer when files run in parallel, so the
    // 10 s default for beforeAll is too tight.
    hookTimeout: 60_000,
    // One worker per file on a many-core machine starts ~20 WASM databases at once and they starve
    // each other (setup went past 60 s). Six workers: the full suite runs in ~45 s instead.
    maxWorkers: 6,
  },
});
