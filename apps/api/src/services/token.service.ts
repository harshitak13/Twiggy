import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { apiTokens } from "../db/schema.js";
import { notFound } from "../http/errors.js";
import { generateApiToken, hashApiToken } from "../auth/apiToken.js";

// What we show about a token. Never the plaintext (we don't have it) or the hash.
const publicColumns = {
  id: apiTokens.id,
  label: apiTokens.label,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
  revokedAt: apiTokens.revokedAt,
};

/** Creates a token. The plaintext is returned exactly once, here. */
export async function createApiToken(db: Db, userId: string, label: string | null) {
  const { plaintext, hash } = generateApiToken();
  const [row] = await db.insert(apiTokens).values({ userId, tokenHash: hash, label }).returning(publicColumns);
  if (!row) throw new Error("Token insert returned no row");
  return { ...row, token: plaintext };
}

export function listApiTokens(db: Db, userId: string) {
  return db.select(publicColumns).from(apiTokens).where(eq(apiTokens.userId, userId)).orderBy(desc(apiTokens.createdAt));
}

/** Revoking twice is fine. Someone else's token, or a made-up id, is a 404. */
export async function revokeApiToken(db: Db, userId: string, tokenId: string) {
  if (!z.uuid().safeParse(tokenId).success) throw notFound("Token");
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: sql`coalesce(${apiTokens.revokedAt}, now())` })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
    .returning(publicColumns);
  if (!row) throw notFound("Token");
  return row;
}

/** Bearer tg_... -> user id, or null when unknown or revoked. */
export async function resolveApiToken(db: Db, plaintext: string): Promise<string | null> {
  const [row] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, hashApiToken(plaintext)), isNull(apiTokens.revokedAt)));
  if (!row) return null;

  // Record usage at most once a minute, so a chatty MCP session doesn't write on every call.
  await db
    .update(apiTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(apiTokens.id, row.id),
        or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, sql`now() - interval '1 minute'`)),
      ),
    );
  return row.userId;
}
