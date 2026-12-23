import { SignJWT, jwtVerify } from "jose";

// Web sessions are stateless JWTs. The API returns the token in the JSON body; the Next.js
// server stores it in its own httpOnly cookie and sends it back as a Bearer header.
// The API itself sets no cookies, so it needs no CSRF protection (DECISIONS.md D7).
const ISSUER = "twiggy-api";
const LIFETIME = "7d";

const key = (secret: string) => new TextEncoder().encode(secret);

export function signSession(userId: string, secret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(LIFETIME)
    .sign(key(secret));
}

/** Returns the user id, or null for any invalid, expired or tampered token. */
export async function verifySession(token: string, secret: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { issuer: ISSUER, algorithms: ["HS256"] });
    return payload.sub ?? null;
  } catch {
    return null;
  }
}
