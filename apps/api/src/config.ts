import { z } from "zod";

// Every secret and setting the API reads, validated once at start-up, so a missing secret
// crashes the deploy instead of failing on the first login.
const Env = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  // HS256 needs at least 256 bits of key; 32 characters is the minimum we accept.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  // Signs preview_order confirmation ids (DECISIONS.md D18). Separate from JWT_SECRET so leaking
  // one doesn't let anyone forge the other.
  CONFIRMATION_SECRET: z.string().min(32, "CONFIRMATION_SECRET must be at least 32 characters"),
  // Optional fixed clock, e.g. "2026-12-27T13:00:00+05:30", for demos and reproducible evals.
  // Unset in normal operation.
  NOW_OVERRIDE: z.iso.datetime({ offset: true }).optional(),
  // Order-status simulator speed: 10 makes a 30-minute delivery take 3 minutes (for demos).
  SIM_SPEEDUP: z.coerce.number().positive().max(600).default(1),
});

export type Config = {
  port: number;
  jwtSecret: string;
  confirmationSecret: string;
  now: () => Date;
  simSpeedup: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  const fixed = parsed.NOW_OVERRIDE ? new Date(parsed.NOW_OVERRIDE) : undefined;
  return {
    port: parsed.PORT,
    jwtSecret: parsed.JWT_SECRET,
    confirmationSecret: parsed.CONFIRMATION_SECRET,
    now: () => fixed ?? new Date(),
    simSpeedup: parsed.SIM_SPEEDUP,
  };
}
