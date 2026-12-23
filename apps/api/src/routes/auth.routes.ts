import { Router } from "express";
import { LoginInput, SignupInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { rateLimit } from "../auth/rateLimit.js";
import { signSession } from "../auth/session.js";
import { login, signup } from "../services/user.service.js";

export function authRoutes(db: Db, jwtSecret: string): Router {
  const router = Router();
  // Separate counters: a burst of failed logins shouldn't also block signups, and vice versa.
  const signupLimit = rateLimit({ limit: 10, windowMs: 60_000 });
  const loginLimit = rateLimit({ limit: 10, windowMs: 60_000 });

  router.post("/signup", signupLimit, async (req, res) => {
    const user = await signup(db, SignupInput.parse(req.body));
    res.status(201).json({ token: await signSession(user.id, jwtSecret), user });
  });

  router.post("/login", loginLimit, async (req, res) => {
    const user = await login(db, LoginInput.parse(req.body));
    res.json({ token: await signSession(user.id, jwtSecret), user });
  });

  return router;
}
