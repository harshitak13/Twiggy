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
  // How many reverse proxies sit in front of us (Render or Railway: 1). Express then takes the
  // client's IP from X-Forwarded-For, so rate limits are per client, not one shared bucket for the
  // proxy. 0 locally, where a client could otherwise fake its IP with that header.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // Browser origins allowed to call the API, comma-separated (the Genie web app's URL).
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^https?:\/\/[^/]+$/, "each CORS origin is scheme://host[:port], no path"))),
});

export type Config = {
  port: number;
  jwtSecret: string;
  confirmationSecret: string;
  now: () => Date;
  simSpeedup: number;
  trustProxy: number;
  corsOrigins: string[];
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
    trustProxy: parsed.TRUST_PROXY,
    corsOrigins: parsed.CORS_ORIGINS,
  };
}
