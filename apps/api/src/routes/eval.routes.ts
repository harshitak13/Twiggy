import { Router } from "express";
import { EvalTokenRequest } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { rateLimit } from "../auth/rateLimit.js";
import { createEvalUser } from "../services/user.service.js";

// The judges' contract (README, "Getting a test token"). Public by design. The rate limit is generous enough for
// a test harness running tasks in parallel, but stops anyone filling the users table.
export function evalRoutes(db: Db): Router {
  const router = Router();

  router.post("/token", rateLimit({ limit: 60, windowMs: 60_000 }), async (req, res) => {
    const { token } = await createEvalUser(db, EvalTokenRequest.parse(req.body));
    // 200 rather than 201: the contract only promises {"token"}, and some harnesses check for 200.
    res.json({ token });
  });

  return router;
}
