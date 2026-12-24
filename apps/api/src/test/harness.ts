import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.js";
import type { Db } from "../db/client.js";
import type { Allergen } from "@twiggy/shared";
import { dishes, restaurants } from "../db/schema.js";
import { createTestDb } from "./db.js";

export const TEST_JWT_SECRET = "test-secret-that-is-at-least-32-characters-long";
export const TEST_CONFIRMATION_SECRET = "test-confirmation-secret-at-least-32-chars";
export const TEST_WEB_ORIGIN = "http://localhost:3000";

// Two cities. Restaurants are placed so each city's centre is a round number
// (Bengaluru (13.0, 77.6), Pune (18.5, 73.85)); R005 and R006 sit exactly on the centre so
// they don't move it.
const R = (
  id: string,
  city: string,
  lat: number,
  lng: number,
  cuisine: string,
  rating: number,
  extra: { isActive?: boolean; opensAtMinute?: number; closesAtMinute?: number } = {},
) => ({
  id,
  name: `Test ${cuisine} ${id.slice(1)}`,
  city,
  lat,
  lng,
  cuisine,
  rating,
  priceBand: 2,
  opensAtMinute: extra.opensAtMinute ?? 600, // 10:00
  closesAtMinute: extra.closesAtMinute ?? 1380, // 23:00
  isActive: extra.isActive ?? true,
  descriptionRaw: "Test.",
  descriptionSafe: "Test.",
  injectionFlag: false,
});

export const TEST_RESTAURANTS = [
  R("R001", "Bengaluru", 12.95, 77.55, "South Indian", 4.5),
  R("R002", "Bengaluru", 13.05, 77.65, "Chinese", 4.0),
  R("R005", "Bengaluru", 13.0, 77.6, "Desserts", 4.8, { isActive: false }), // closed today
  R("R003", "Pune", 18.45, 73.8, "North Indian", 4.2),
  R("R004", "Pune", 18.55, 73.9, "Healthy", 3.9),
  R("R006", "Pune", 18.5, 73.85, "Biryani", 4.6, { opensAtMinute: 1080, closesAtMinute: 120 }), // 18:00-02:00
];

type DishSpec = {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jain?: boolean;
  spice: number;
  price: number;
  prep: number;
  allergens?: Allergen[];
  // Allergens our seed inferred from the name (not declared by the dataset).
  inferred?: Allergen[];
  rating?: number;
  available?: boolean;
};

const D = (spec: DishSpec) => {
  const declared = spec.allergens ?? [];
  const inferred = spec.inferred ?? [];
  return {
    id: spec.id,
    restaurantId: spec.restaurantId,
    name: spec.name,
    cuisine: TEST_RESTAURANTS.find((r) => r.id === spec.restaurantId)!.cuisine,
    vegType: spec.vegType,
    jainFriendly: spec.jain ?? false,
    jainFriendlyDeclared: spec.jain ?? false,
    spiceLevel: spec.spice,
    allergens: [...declared, ...inferred],
    allergensDeclared: declared,
    allergensInferred: inferred,
    price: spec.price,
    prepTimeMin: spec.prep,
    rating: spec.rating ?? 4,
    isAvailable: spec.available ?? true,
  };
};

export const TEST_DISHES = [
  // R001 Bengaluru, South Indian
  D({ id: "D0001", restaurantId: "R001", name: "Masala Dosa", vegType: "veg", spice: 2, price: 120, prep: 10 }),
  D({ id: "D0002", restaurantId: "R001", name: "Groundnut Chutney Dosa", vegType: "veg", spice: 3, price: 150, prep: 12, inferred: ["peanut"] }),
  D({ id: "D0003", restaurantId: "R001", name: "Chettinad Chicken", vegType: "nonveg", spice: 4, price: 280, prep: 18 }),
  D({ id: "D0004", restaurantId: "R001", name: "Idli Sambar", vegType: "veg", jain: true, spice: 1, price: 90, prep: 10 }),
  D({ id: "D0005", restaurantId: "R001", name: "Egg Dosa", vegType: "egg", spice: 2, price: 140, prep: 12, allergens: ["egg"] }),
  D({ id: "D0013", restaurantId: "R001", name: "Rava Dosa", vegType: "veg", spice: 1, price: 130, prep: 12, available: false }),
  // R002 Bengaluru, Chinese
  D({ id: "D0006", restaurantId: "R002", name: "Schezwan Fried Rice", vegType: "veg", spice: 4, price: 250, prep: 15, allergens: ["soy"] }),
  D({ id: "D0007", restaurantId: "R002", name: "Chilli Paneer", vegType: "veg", spice: 3, price: 320, prep: 20, allergens: ["dairy", "soy"] }),
  D({ id: "D0008", restaurantId: "R002", name: "Kung Pao Chicken", vegType: "nonveg", spice: 4, price: 300, prep: 15, allergens: ["peanut", "soy"] }),
  // R005 Bengaluru, Desserts, closed today
  D({ id: "D0009", restaurantId: "R005", name: "Gulab Jamun", vegType: "veg", spice: 0, price: 100, prep: 10, allergens: ["dairy", "gluten"] }),
  // R003 Pune, North Indian
  D({ id: "D0010", restaurantId: "R003", name: "Dal Makhani", vegType: "veg", spice: 2, price: 200, prep: 20, allergens: ["dairy"] }),
  // R004 Pune, Healthy
  D({ id: "D0011", restaurantId: "R004", name: "Fish Fry", vegType: "nonveg", spice: 3, price: 260, prep: 15, inferred: ["fish"] }),
  // R006 Pune, Biryani, open 18:00-02:00
  D({ id: "D0012", restaurantId: "R006", name: "Veg Dum Biryani", vegType: "veg", spice: 3, price: 260, prep: 25, allergens: ["tree_nut"] }),
];

// 13:00 IST on a weekday: daytime restaurants are open, the late-night one is closed.
export const TEST_NOW = new Date("2026-12-23T13:00:00+05:30");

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
  setNow: (date: Date) => void;
  // Sets the app's clock to this many minutes after TEST_NOW (expiry and order-status tests).
  advanceTo: (minutesAfterTestNow: number) => void;
  close: () => void;
};

/**
 * A real HTTP server on a random port, backed by a fresh in-memory database holding the
 * fixture above. `now` is the clock the app sees; tests can move it with setNow.
 */
export async function startTestApp(): Promise<TestApp> {
  const db = await createTestDb();
  await db.insert(restaurants).values(TEST_RESTAURANTS);
  await db.insert(dishes).values(TEST_DISHES);

  let now = TEST_NOW;
  const server: Server = createApp({
    db,
    jwtSecret: TEST_JWT_SECRET,
    confirmationSecret: TEST_CONFIRMATION_SECRET,
    now: () => now,
    simSpeedup: 1,
    trustProxy: 0,
    corsOrigins: [TEST_WEB_ORIGIN],
    // Fast, so the order-stream tests take milliseconds, not seconds.
    orderStreamTiming: { checkMs: 20, heartbeatMs: 50 },
  }).listen(0);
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

  return {
    db,
    baseUrl,
    call,
    setNow: (date) => (now = date),
    advanceTo: (minutes) => (now = new Date(TEST_NOW.getTime() + minutes * 60_000)),
    close: () => server.close(),
  };
}

/** Creates an eval user with this profile and returns their tg_ token. */
export async function evalUser(
  app: TestApp,
  profile: { diet: string; allergens?: string[]; city: string; budget?: number },
): Promise<string> {
  const res = await app.call<{ token: string }>("POST", "/api/eval/token", { body: profile });
  if (res.status !== 200) throw new Error(`eval token failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}

/** Signs up a fresh user and returns their session JWT. */
export async function signupUser(app: TestApp, email: string): Promise<string> {
  const res = await app.call<{ token: string }>("POST", "/api/auth/signup", { body: { email, password: "correct horse battery", name: "T" } });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}
