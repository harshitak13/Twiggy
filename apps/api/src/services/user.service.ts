import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { EvalTokenRequest, LoginInput, SignupInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { apiTokens, profiles, users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../auth/password.js";
import { generateApiToken } from "../auth/apiToken.js";
import { listCities, resolveCity } from "./geo.service.js";

export type PublicUser = { id: string; email: string; name: string | null };

// Postgres error 23505 = unique_violation. Drizzle may wrap the driver error, so look at the cause too.
function isUniqueViolation(error: unknown): boolean {
  const codeOf = (e: unknown) => (typeof e === "object" && e !== null && "code" in e ? e.code : undefined);
  const cause = typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
  return codeOf(error) === "23505" || codeOf(cause) === "23505";
}

const emailTaken = () => new HttpError(409, "email_taken", "An account with this email already exists");

/**
 * Creates a user with a starter profile: vegetarian, no allergens, centre of the first city.
 * "veg" is the cautious default: until the user says otherwise we never suggest meat or egg.
 * The web app asks for the real diet, allergens and address right after signup.
 */
export async function signup(db: Db, input: SignupInput): Promise<PublicUser> {
  const [defaultCity] = await listCities(db);
  if (!defaultCity) throw new Error("No cities in the database: run the seed first");

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email));
  if (existing) throw emailTaken();

  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email: input.email, passwordHash, name: input.name })
        .returning({ id: users.id, email: users.email, name: users.name });
      if (!user) throw new Error("User insert returned no row");
      await tx.insert(profiles).values({
        userId: user.id,
        diet: "veg",
        allergens: [],
        city: defaultCity.name,
        lat: defaultCity.centre.lat,
        lng: defaultCity.centre.lng,
      });
      return user;
    });
  } catch (error) {
    // Two signups with the same email at the same moment: the unique index decides.
    if (isUniqueViolation(error)) throw emailTaken();
    throw error;
  }
}

export async function login(db: Db, input: LoginInput): Promise<PublicUser> {
  const [user] = await db.select().from(users).where(eq(users.email, input.email));
  const invalid = new HttpError(401, "invalid_credentials", "Email or password is wrong");

  // Eval users have no password and can never log in this way.
  if (!user || !user.passwordHash) {
    await burnPasswordCheck(input.password);
    throw invalid;
  }
  if (!(await verifyPassword(user.passwordHash, input.password))) throw invalid;
  return { id: user.id, email: user.email, name: user.name };
}

/**
 * The judges' contract. Every call makes a brand-new user, so calls never interfere with each
 * other and retrying is harmless (a retry just makes another throwaway user).
 * User, profile and token are written in one transaction: a failure leaves nothing behind.
 */
export async function createEvalUser(db: Db, input: EvalTokenRequest): Promise<{ userId: string; token: string }> {
  const city = await resolveCity(db, input.city);
  const { plaintext, hash } = generateApiToken();

  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      // .invalid is a reserved TLD, so these addresses can never belong to a real person.
      .values({ email: `eval-${randomUUID()}@eval.twiggy.invalid`, name: "Eval user" })
      .returning({ id: users.id });
    if (!user) throw new Error("User insert returned no row");
    await tx.insert(profiles).values({
      userId: user.id,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.budget ?? null,
      city: city.name,
      addressLine: `${city.name} city centre`,
      lat: city.centre.lat,
      lng: city.centre.lng,
    });
    await tx.insert(apiTokens).values({ userId: user.id, tokenHash: hash, label: "eval" });
    return user.id;
  });

  return { userId, token: plaintext };
}
