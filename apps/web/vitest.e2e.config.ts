import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Scripted Genie conversations against the local API (pnpm --filter api local) and a real LLM.
// Kept out of `pnpm test`: they need an API key, take minutes, and talk to a model.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.e2e.ts"],
    fileParallelism: false,
    silent: false, // show E2E_VERBOSE transcripts of passing conversations too
    testTimeout: 240_000,
    hookTimeout: 120_000, // the E2E_PAUSE_MS pause runs in afterEach
    // No retries: a flaky pass would hide exactly the failures EVAL_LOG.md is for.
  },
});
