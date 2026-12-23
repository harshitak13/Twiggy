import { Router } from "express";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { listCities } from "../services/geo.service.js";
import { getOrder } from "../services/order.service.js";

// Public: the cities we deliver to and their pickable localities (for the profile form).
export function cityRoutes(db: Db): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    const cities = await listCities(db);
    res.json({ cities: cities.map((c) => ({ name: c.name, centre: c.centre, localities: c.localities })) });
  });
  return router;
}

export function orderRoutes(db: Db): Router {
  const router = Router();
  router.get("/:id", async (req, res) => {
    res.json(await getOrder(db, userIdOf(req), req.params.id));
  });
  return router;
}
