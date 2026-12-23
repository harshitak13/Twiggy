import { Router } from "express";
import { MenuFilters, SearchFilters } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { getMenu, searchRestaurants } from "../services/catalog.service.js";

// Behind requireUser: results depend on who is asking (diet, allergens, address).
export function catalogRoutes(db: Db, now: () => Date): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    res.json(await searchRestaurants(db, userIdOf(req), SearchFilters.parse(req.query), now()));
  });

  router.get("/:id/menu", async (req, res) => {
    res.json(await getMenu(db, userIdOf(req), req.params.id, MenuFilters.parse(req.query), now()));
  });

  return router;
}
