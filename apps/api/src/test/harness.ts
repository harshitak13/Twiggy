import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.js";
import type { Db } from "../db/client.js";
import { restaurants } from "../db/schema.js";
import { createTestDb } from "./db.js";

export const TEST_JWT_SECRET = "test-secret-that-is-at-least-32-characters-long";

// Two cities, two restaurants each, with coordinates chosen so the centres are round numbers:
// Bengaluru centre = (13.0, 77.6), Pune centre = (18.5, 73.85).
const RESTAURANTS = [
  { id: "R001", city: "Bengaluru", lat: 12.95, lng: 77.55 },
  { id: "R002", city: "Bengaluru", lat: 13.05, lng: 77.65 },
  { id: "R003", city: "Pune", lat: 18.45, lng: 73.8 },
  { id: "R004", city: "Pune", lat: 18.55, lng: 73.9 },
].map((r) => ({
  ...r,
  name: `Test ${r.id}`,
  cuisine: "South Indian",
  rating: 4,
  priceBand: 2,
  opensAtMinute: 600,
  closesAtMinute: 1380,
  isActive: true,
  descriptionRaw: "Test.",
  descriptionSafe: "Test.",
  injectionFlag: false,
}));

export type TestApp = {
  db: Db;
  baseUrl: string;
  // T is the body shape the test expects. It is an assertion, not a check: the test's own
  // expect() calls do the checking.
  call: <T = unknown>(
    method: string,
    path: string,
    options?: { token?: string; body?: unknown },
  ) => Promise<{ status: number; body: T }>;
  close: () => void;
};

/** A real HTTP server on a random port, backed by a fresh in-memory database. */
export async function startTestApp(): Promise<TestApp> {
  const db = await createTestDb();
  await db.insert(restaurants).values(RESTAURANTS);

  const server: Server = createApp({ db, jwtSecret: TEST_JWT_SECRET }).listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://localhost:${port}`;

  const call: TestApp["call"] = async <T,>(method: string, path: string, options: { token?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };

  return { db, baseUrl, call, close: () => server.close() };
}

/** Signs up a fresh user and returns their session JWT. */
export async function signupUser(app: TestApp, email: string): Promise<string> {
  const res = await app.call<{ token: string }>("POST", "/api/auth/signup", { body: { email, password: "correct horse battery", name: "T" } });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}
