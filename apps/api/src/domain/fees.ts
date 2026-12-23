import { DELIVERY_BASE_FEE, DELIVERY_FEE_PER_KM } from "./delivery.config.js";

/** Rupees for delivering over this straight-line distance: base + per started km. */
export function deliveryFee(distanceKm: number): number {
  return DELIVERY_BASE_FEE + DELIVERY_FEE_PER_KM * Math.ceil(distanceKm);
}
