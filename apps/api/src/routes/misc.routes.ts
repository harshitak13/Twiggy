import { Router } from "express";
import type { Db } from "../db/client.js";
import { listCities } from "../services/geo.service.js";

// Public: the cities we deliver to and their pickable localities (for the profile form).
export function cityRoutes(db: Db): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    const cities = await listCities(db);
    res.json({ cities: cities.map((c) => ({ name: c.name, centre: c.centre, localities: c.localities })) });
  });
  return router;
}
