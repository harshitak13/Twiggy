import { z } from "zod";

// Every secret and setting the API reads, validated once at start-up, so a missing secret
// crashes the deploy instead of failing on the first login.
const Env = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  // HS256 needs at least 256 bits of key; 32 characters is the minimum we accept.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  // Optional fixed clock, e.g. "2026-12-27T13:00:00+05:30", for demos and reproducible evals.
  // Only opening hours read it. Unset in normal operation.
  NOW_OVERRIDE: z.iso.datetime({ offset: true }).optional(),
});

export type Config = { port: number; jwtSecret: string; now: () => Date };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  const fixed = parsed.NOW_OVERRIDE ? new Date(parsed.NOW_OVERRIDE) : undefined;
  return { port: parsed.PORT, jwtSecret: parsed.JWT_SECRET, now: () => fixed ?? new Date() };
}
