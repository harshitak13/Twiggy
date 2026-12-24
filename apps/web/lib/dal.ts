import "server-only";
import { redirect } from "next/navigation";
import { CartOutput, OrderOutput } from "@twiggy/shared";
import { z } from "zod";
import { apiFetch } from "./api";
import { getSession } from "./session";
import type { Session } from "./sessionToken";

// Data access layer: every page and route handler that needs the user goes through here, so the
// session check sits next to the data instead of in a layout (layouts don't re-run on navigation).
// API responses are parsed with zod: the web app trusts the API's shape no more than any input.

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export const Profile = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()),
  defaultBudget: z.number().nullable(),
  city: z.string(),
  addressLine: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
});
export type Profile = z.infer<typeof Profile>;

const Locality = z.object({ id: z.string(), name: z.string(), lat: z.number(), lng: z.number() });
export const Cities = z.object({ cities: z.array(z.object({ name: z.string(), localities: z.array(Locality) })) });
export type City = z.infer<typeof Cities>["cities"][number];

/** Reads and parses one API resource. A 401 means the API session expired: log in again. */
async function load<T>(session: Session, path: string, schema: z.ZodType<T>): Promise<T> {
  const res = await apiFetch(path, { token: session.jwt });
  if (!res.ok && res.status === 401) redirect("/login?expired=1");
  if (!res.ok) throw new Error(`${path}: ${res.error.message}`);
  return schema.parse(res.data);
}

export const loadProfile = (session: Session) => load(session, "/api/profile", Profile);
export const loadCart = (session: Session) => load(session, "/api/cart", CartOutput);
export const loadOrders = (session: Session) => load(session, "/api/orders", z.object({ orders: z.array(OrderOutput) }));

export async function loadCities(): Promise<City[]> {
  const res = await apiFetch("/api/cities");
  if (!res.ok) throw new Error(`/api/cities: ${res.error.message}`);
  return Cities.parse(res.data).cities;
}
