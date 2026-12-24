import "server-only";
import { cookies } from "next/headers";
import { config } from "./config";
import { SESSION_MAX_AGE_SECONDS, openSession, sealSession, type Session } from "./sessionToken";

const COOKIE = "genie_session";

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  return openSession(store.get(COOKIE)?.value, config().SESSION_SECRET);
}

/** Only from a Server Action or Route Handler: cookies can't be set while rendering. */
export async function setSession(session: Session): Promise<void> {
  const store = await cookies();
  store.set(COOKIE, await sealSession(session, config().SESSION_SECRET), {
    httpOnly: true, // page scripts can't read it, so an XSS bug can't steal the tokens
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // not sent on cross-site POSTs (CSRF), still sent when following a link here
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSession(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE);
}
