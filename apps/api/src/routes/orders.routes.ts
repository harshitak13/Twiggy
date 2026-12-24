import { Router } from "express";
import { CancelOrderInput, PlaceOrderInput } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { userIdOf } from "../auth/requireUser.js";
import { placeOrder, previewOrder, type CheckoutSettings } from "../services/checkout.service.js";
import { cancelOrder, listOrders, trackOrder } from "../services/order.service.js";
import { orderStream, type StreamTiming } from "./orderStream.js";

export function orderRoutes(db: Db, now: () => Date, settings: CheckoutSettings, streamTiming: StreamTiming): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    res.json(await listOrders(db, userIdOf(req), now(), settings.simSpeedup));
  });

  // Registered before "/:id" routes so "preview" is never read as an order id.
  router.post("/preview", async (req, res) => {
    res.json(await previewOrder(db, userIdOf(req), now(), settings));
  });

  router.post("/", async (req, res) => {
    // A request with no body at all must still reach the service, which answers CONFIRMATION_REQUIRED.
    const input = PlaceOrderInput.parse(req.body ?? {});
    res.status(201).json(await placeOrder(db, userIdOf(req), input, now(), settings));
  });

  router.get("/:id", async (req, res) => {
    res.json(await trackOrder(db, userIdOf(req), req.params.id, now(), settings.simSpeedup));
  });

  // Live tracking (Server-Sent Events); see orderStream.ts.
  router.get("/:id/stream", orderStream(db, now, settings.simSpeedup, streamTiming));

  router.post("/:id/cancel", async (req, res) => {
    const { reason } = CancelOrderInput.parse(req.body ?? {});
    res.json(await cancelOrder(db, userIdOf(req), req.params.id, reason, now(), settings.simSpeedup));
  });

  return router;
}
