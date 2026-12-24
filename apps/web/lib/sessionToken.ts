import { createHash } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";

// What the session cookie holds, encrypted (not just signed): the browser can neither read the
// MCP token nor change which user the cookie belongs to. Pure functions, so they can be tested
// without Next's cookie store (lib/session.ts does the cookie part).

export const Session = z.object({
  // The API's session JWT: used for /api/profile, /api/tokens and the side panel.
  jwt: z.string().min(1),
  // The user's tg_ MCP token, used by the chat agent. Never sent to the browser in readable form.
  mcpToken: z.string().startsWith("tg_"),
  // Its id, so logout can revoke it.
  mcpTokenId: z.string().min(1),
  email: z.string(),
});
export type Session = z.infer<typeof Session>;

export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // the API's JWT lives 7 days too

// A256GCM needs exactly 32 bytes; hashing the secret gives that whatever its length.
const keyFrom = (secret: string) => createHash("sha256").update(secret).digest();

export async function sealSession(session: Session, secret: string, now = new Date()): Promise<string> {
  return new EncryptJWT({ ...session })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor(now.getTime() / 1000) + SESSION_MAX_AGE_SECONDS)
    .encrypt(keyFrom(secret));
}

/** The session, or null if the cookie is missing, tampered with, expired or from another secret. */
export async function openSession(sealed: string | undefined, secret: string): Promise<Session | null> {
  if (!sealed) return null;
  try {
    const { payload } = await jwtDecrypt(sealed, keyFrom(secret));
    const parsed = Session.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
