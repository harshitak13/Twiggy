import { expect, test } from "vitest";
import type { Request, Response } from "express";
import { rateLimit } from "./rateLimit.js";

// Drives the middleware directly with a fake clock, so the test needs no server and no waiting.
function harness(limit: number, windowMs: number) {
  let t = 0;
  const middleware = rateLimit({ limit, windowMs, now: () => t });
  const hit = (ip: string) => {
    let status = 200;
    let passed = false;
    const res = {
      setHeader: () => res,
      status: (s: number) => ((status = s), res),
      json: () => res,
    };
    middleware({ ip } as Request, res as unknown as Response, () => (passed = true));
    return passed ? 200 : status;
  };
  return { hit, advance: (ms: number) => (t += ms) };
}

test("allows `limit` requests per window, then 429", () => {
  const { hit } = harness(2, 1000);
  expect([hit("a"), hit("a"), hit("a")]).toEqual([200, 200, 429]);
});

test("counts each IP separately", () => {
  const { hit } = harness(1, 1000);
  expect([hit("a"), hit("b"), hit("a")]).toEqual([200, 200, 429]);
});

test("a new window starts after windowMs", () => {
  const { hit, advance } = harness(1, 1000);
  expect(hit("a")).toBe(200);
  expect(hit("a")).toBe(429);
  advance(1000);
  expect(hit("a")).toBe(200);
});
