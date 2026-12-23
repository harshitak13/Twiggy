import { createHash, randomBytes } from "node:crypto";

// MCP/API tokens: "tg_" + 32 random bytes (base64url). The prefix lets requireUser tell them
// apart from JWTs and makes leaked tokens easy to grep for. Only the SHA-256 is stored;
// a plain hash (no salt, no argon2) is enough because the secret is 256 random bits.
export const API_TOKEN_PREFIX = "tg_";

export function generateApiToken(): { plaintext: string; hash: string } {
  const plaintext = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { plaintext, hash: hashApiToken(plaintext) };
}

export function hashApiToken(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}
