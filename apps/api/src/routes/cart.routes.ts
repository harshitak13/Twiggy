import { Router } from "express";
import { AddToCartInput, UpdateCartItemInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { addToCart, clearCart, updateCartItem, viewCart } from "../services/cart.service.js";

// Each user has exactly one cart, so no route takes a cart id: there is nothing to address
// across users. Every response is the whole cart after the change.
export function cartRoutes(db: Db, now: () => Date): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    res.json(await viewCart(db, userIdOf(req), now()));
  });

  router.post("/items", async (req, res) => {
    res.json(await addToCart(db, userIdOf(req), AddToCartInput.parse(req.body), now()));
  });

  router.patch("/items/:dishId", async (req, res) => {
    const { qty } = UpdateCartItemInput.parse(req.body);
    res.json(await updateCartItem(db, userIdOf(req), req.params.dishId, qty, now()));
  });

  router.delete("/items/:dishId", async (req, res) => {
    res.json(await updateCartItem(db, userIdOf(req), req.params.dishId, 0, now()));
  });

  router.delete("/", async (req, res) => {
    res.json(await clearCart(db, userIdOf(req), now()));
  });

  return router;
}
