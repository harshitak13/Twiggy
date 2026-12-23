import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { createApiToken, listApiTokens, revokeApiToken } from "../services/token.service.js";

const CreateTokenInput = z.object({ label: z.string().trim().min(1).max(50).optional() });

export function tokenRoutes(db: Db): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const { label } = CreateTokenInput.parse(req.body ?? {});
    res.status(201).json(await createApiToken(db, userIdOf(req), label ?? null));
  });

  router.get("/", async (req, res) => {
    res.json({ tokens: await listApiTokens(db, userIdOf(req)) });
  });

  router.delete("/:id", async (req, res) => {
    res.json(await revokeApiToken(db, userIdOf(req), req.params.id));
  });

  return router;
}
