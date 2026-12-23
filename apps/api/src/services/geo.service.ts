import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { restaurants } from "../db/schema.js";
import { HttpError } from "../http/errors.js";

// The dataset gives users no addresses (docs/DATASET_NOTES.md §2), so every location we offer
// is derived from where that city's restaurants are: the centre is the mean of their
// coordinates, and four localities sit halfway between the centre and the edge of the
// restaurant area. Names are compass points because we don't know real neighbourhood names.

export type Point = { lat: number; lng: number };
export type Locality = Point & { id: string; name: string };
export type City = {
  name: string;
  centre: Point;
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  localities: Locality[];
};

// How far outside the restaurant area a raw lat/lng may be and still count as the city:
// 0.05° is about 5 km.
const CITY_MARGIN_DEGREES = 0.05;

function buildLocalities(name: string, centre: Point, b: City["bounds"]): Locality[] {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const half = (from: number, to: number) => from + (to - from) / 2;
  return [
    { id: `${slug}-central`, name: `${name} Central`, ...centre },
    { id: `${slug}-north`, name: `${name} North`, lat: half(centre.lat, b.maxLat), lng: centre.lng },
    { id: `${slug}-south`, name: `${name} South`, lat: half(centre.lat, b.minLat), lng: centre.lng },
    { id: `${slug}-east`, name: `${name} East`, lat: centre.lat, lng: half(centre.lng, b.maxLng) },
    { id: `${slug}-west`, name: `${name} West`, lat: centre.lat, lng: half(centre.lng, b.minLng) },
  ];
}

async function queryCities(db: Db): Promise<City[]> {
  const rows = await db
    .select({
      name: restaurants.city,
      lat: sql<number>`avg(${restaurants.lat})::float8`,
      lng: sql<number>`avg(${restaurants.lng})::float8`,
      minLat: sql<number>`min(${restaurants.lat})`,
      maxLat: sql<number>`max(${restaurants.lat})`,
      minLng: sql<number>`min(${restaurants.lng})`,
      maxLng: sql<number>`max(${restaurants.lng})`,
    })
    .from(restaurants)
    .groupBy(restaurants.city)
    .orderBy(restaurants.city);

  return rows.map((r) => {
    const centre = { lat: r.lat, lng: r.lng };
    const bounds = { minLat: r.minLat, maxLat: r.maxLat, minLng: r.minLng, maxLng: r.maxLng };
    return { name: r.name, centre, bounds, localities: buildLocalities(r.name, centre, bounds) };
  });
}

// Restaurants only change when we re-seed, so the city list is computed once per database
// (per process) and reused: this keeps /api/eval/token to a single write transaction.
const cache = new WeakMap<Db, Promise<City[]>>();

export function listCities(db: Db): Promise<City[]> {
  let cities = cache.get(db);
  if (!cities) {
    cities = queryCities(db);
    cache.set(db, cities);
    // Don't cache a failure (e.g. the db was briefly unreachable).
    cities.catch(() => cache.delete(db));
  }
  return cities;
}

/** Case-insensitive city lookup. Unknown city -> 400 listing the valid ones. */
export async function resolveCity(db: Db, input: string): Promise<City> {
  const cities = await listCities(db);
  const city = cities.find((c) => c.name.toLowerCase() === input.trim().toLowerCase());
  if (!city) {
    throw new HttpError(400, "unknown_city", `We don't deliver in "${input}"`, {
      validCities: cities.map((c) => c.name),
    });
  }
  return city;
}

export function isInsideCity(city: City, point: Point): boolean {
  const b = city.bounds;
  const m = CITY_MARGIN_DEGREES;
  return (
    point.lat >= b.minLat - m && point.lat <= b.maxLat + m && point.lng >= b.minLng - m && point.lng <= b.maxLng + m
  );
}
