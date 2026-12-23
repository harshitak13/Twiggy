import { hash, verify } from "@node-rs/argon2";

// argon2id with the library defaults (memory-hard), the current OWASP recommendation.
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}

// Login runs a real verify even when the email doesn't exist, so response time doesn't reveal
// which emails have accounts. The hash is computed once, lazily.
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hash("not-a-real-password");
  await verify(await dummyHash, password);
}
