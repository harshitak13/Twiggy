import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startTestApp, type TestApp } from "../test/harness.js";

type AuthResponse = { token: string; user: { id: string; email: string; name: string } };

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.close());

describe("signup and login", () => {
  test("signup returns a session JWT that opens protected routes, with a cautious default profile", async () => {
    const res = await app.call<AuthResponse>("POST", "/api/auth/signup", {
      body: { email: "Asha@Example.com", password: "correct horse battery", name: "Asha" },
    });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: "asha@example.com", name: "Asha" });
    expect(res.body).not.toHaveProperty("user.passwordHash");

    const profile = await app.call("GET", "/api/profile", { token: res.body.token });
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({ diet: "veg", allergens: [], city: "Bengaluru", lat: 13, lng: 77.6 });
  });

  test("duplicate email (any case) is a 409", async () => {
    const res = await app.call("POST", "/api/auth/signup", {
      body: { email: "ASHA@example.com", password: "another password", name: "Asha 2" },
    });
    expect(res.status).toBe(409);
  });

  test("login works with the right password only", async () => {
    const ok = await app.call<AuthResponse>("POST", "/api/auth/login", {
      body: { email: "asha@example.com", password: "correct horse battery" },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toMatch(/^ey/);

    const wrong = await app.call("POST", "/api/auth/login", { body: { email: "asha@example.com", password: "nope" } });
    const unknown = await app.call("POST", "/api/auth/login", { body: { email: "nobody@example.com", password: "nope" } });
    // Same status and message for both: the response doesn't reveal which emails exist.
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  test("short passwords and bad emails are rejected with field-level issues", async () => {
    const res = await app.call<{ issues: Array<{ path: string }> }>("POST", "/api/auth/signup", {
      body: { email: "not-an-email", password: "short", name: "X" },
    });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i) => i.path).sort()).toEqual(["email", "password"]);
  });

  test("a tampered or missing token is a 401", async () => {
    expect((await app.call("GET", "/api/profile")).status).toBe(401);
    expect((await app.call("GET", "/api/profile", { token: "eyJhbGciOiJIUzI1NiJ9.e30.bad" })).status).toBe(401);
  });

  test("login is rate limited", async () => {
    const statuses: number[] = [];
    // 3 logins already happened above; the limit is 10 per minute.
    for (let i = 0; i < 8; i++) {
      statuses.push((await app.call("POST", "/api/auth/login", { body: { email: "x@example.com", password: "x" } })).status);
    }
    expect(statuses.slice(0, 7).every((s) => s === 401)).toBe(true);
    expect(statuses[7]).toBe(429);
  });
});
