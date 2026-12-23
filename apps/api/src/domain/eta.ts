import { AVG_SPEED_KMPH, HANDOFF_BUFFER_MIN } from "./delivery.config.js";

export type Point = { lat: number; lng: number };

const EARTH_RADIUS_KM = 6371;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle ("as the crow flies") distance in km. */
export function haversineKm(a: Point, b: Point): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  return (distanceKm / AVG_SPEED_KMPH) * 60;
}

/**
 * Minutes from ordering to the door: cooking, then riding, then handing over.
 * Rounded up, because promising 29.2 minutes as "29" would be late every time.
 */
export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.ceil(prepMinutes + travelMinutes(distanceKm) + HANDOFF_BUFFER_MIN);
}

/** Restaurant-level ETA: a typical dish, so the median prep time of the menu. */
export function restaurantEtaMinutes(menuPrepMinutes: number[], distanceKm: number): number {
  return etaMinutes(median(menuPrepMinutes), distanceKm);
}

/** Cart ETA: dishes cook in parallel, so the slowest one decides. */
export function cartEtaMinutes(itemPrepMinutes: number[], distanceKm: number): number {
  return etaMinutes(Math.max(0, ...itemPrepMinutes), distanceKm);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
