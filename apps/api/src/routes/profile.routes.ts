import { Router } from "express";
import { ProfileUpdate } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { getProfile, updateProfile, type Profile } from "../services/profile.service.js";

// The API shape hides user_id: the caller already knows who they are.
function toJson(p: Profile) {
  return {
    diet: p.diet,
    allergens: p.allergens,
    defaultBudget: p.defaultBudget,
    city: p.city,
    addressLine: p.addressLine,
    lat: p.lat,
    lng: p.lng,
  };
}

export function profileRoutes(db: Db): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    res.json(toJson(await getProfile(db, userIdOf(req))));
  });

  router.put("/", async (req, res) => {
    res.json(toJson(await updateProfile(db, userIdOf(req), ProfileUpdate.parse(req.body))));
  });

  return router;
}
