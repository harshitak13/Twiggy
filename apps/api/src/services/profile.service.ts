import { eq } from "drizzle-orm";
import type { ProfileUpdate } from "@twiggy/shared";
import type { Db } from "../db/client.js";
import { profiles } from "../db/schema.js";
import { HttpError, notFound } from "../http/errors.js";
import { isInsideCity, resolveCity, type Point } from "./geo.service.js";

export type Profile = typeof profiles.$inferSelect;

export async function getProfile(db: Db, userId: string): Promise<Profile> {
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  if (!profile) throw notFound("Profile");
  return profile;
}

/** Where orders go, as text: the address line, or the map pin when the user gave none. */
export function deliverTo(profile: Profile): string {
  return profile.addressLine ?? `${profile.city} (map pin ${profile.lat.toFixed(4)}, ${profile.lng.toFixed(4)})`;
}

export async function updateProfile(db: Db, userId: string, input: ProfileUpdate): Promise<Profile> {
  const current = await getProfile(db, userId);
  const city = await resolveCity(db, input.city ?? current.city);
  const cityChanged = city.name !== current.city;

  // Work out the delivery point. A user can never end up with a point in another city:
  // search and ETA are per city, and cross-city delivery is not a thing we offer.
  let point: Point = { lat: current.lat, lng: current.lng };
  if (input.locality !== undefined) {
    const locality = city.localities.find((l) => l.id === input.locality);
    if (!locality) {
      throw new HttpError(400, "unknown_locality", `"${input.locality}" is not a locality in ${city.name}`, {
        validLocalities: city.localities.map((l) => l.id),
      });
    }
    point = { lat: locality.lat, lng: locality.lng };
  } else if (input.lat !== undefined && input.lng !== undefined) {
    point = { lat: input.lat, lng: input.lng };
    if (!isInsideCity(city, point)) {
      throw new HttpError(400, "location_outside_city", `That location is not in ${city.name}`);
    }
  } else if (cityChanged) {
    point = city.centre;
  }

  // Moving city without a new address line clears the old one, which would now be wrong.
  const addressLine = input.addressLine !== undefined ? input.addressLine : cityChanged ? null : current.addressLine;

  const [updated] = await db
    .update(profiles)
    .set({
      city: city.name,
      lat: point.lat,
      lng: point.lng,
      addressLine,
      ...(input.diet !== undefined && { diet: input.diet }),
      ...(input.allergens !== undefined && { allergens: input.allergens }),
      ...(input.defaultBudget !== undefined && { defaultBudget: input.defaultBudget }),
    })
    .where(eq(profiles.userId, userId))
    .returning();
  if (!updated) throw notFound("Profile");
  return updated;
}
