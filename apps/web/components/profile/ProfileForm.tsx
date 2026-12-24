"use client";

import { useActionState, useState } from "react";
import { saveProfile } from "@/app/actions/profile";
import type { City, Profile } from "@/lib/dal";

const DIETS = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain (no onion, garlic, root vegetables)" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
] as const;

type Props = { profile: Profile; cities: City[]; allergens: string[] };

export function ProfileForm({ profile, cities, allergens }: Props) {
  const [state, formAction, pending] = useActionState(saveProfile, undefined);
  const [cityName, setCityName] = useState(profile.city);
  const city = cities.find((c) => c.name === cityName);
  // The API stores a point, not a locality id: preselect the locality sitting exactly on that point.
  const currentLocality = city?.localities.find((l) => l.lat === profile.lat && l.lng === profile.lng);

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium">Diet</legend>
        {DIETS.map((d) => (
          <label key={d.value} className="flex items-center gap-2 text-sm">
            <input type="radio" name="diet" value={d.value} defaultChecked={profile.diet === d.value} />
            {d.label}
          </label>
        ))}
      </fieldset>

      <fieldset>
        <legend className="mb-1 font-medium">Allergies</legend>
        <div className="grid grid-cols-2 gap-1">
          {allergens.map((a) => (
            <label key={a} className="flex items-center gap-2 text-sm capitalize">
              <input type="checkbox" name="allergens" value={a} defaultChecked={profile.allergens.includes(a)} />
              {a.replaceAll("_", " ")}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Budget per order (₹, optional)</span>
        <input
          type="number"
          name="budget"
          min={1}
          step={1}
          defaultValue={profile.defaultBudget ?? ""}
          className="w-40 rounded border px-3 py-2"
        />
      </label>

      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">City</span>
          <select name="city" value={cityName} onChange={(e) => setCityName(e.target.value)} className="rounded border px-3 py-2">
            {cities.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">Locality</span>
          {/* key: a new city resets the choice to its first locality */}
          <select
            key={cityName}
            name="locality"
            defaultValue={currentLocality?.id ?? (cityName === profile.city ? "" : city?.localities[0]?.id)}
            className="rounded border px-3 py-2"
          >
            {cityName === profile.city && !currentLocality && <option value="">Keep my current location</option>}
            {city?.localities.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Address line (optional)</span>
        <input name="addressLine" maxLength={200} defaultValue={profile.addressLine ?? ""} className="rounded border px-3 py-2" />
      </label>

      {state?.message && <p className="text-sm text-red-600" role="alert">{state.message}</p>}
      <button disabled={pending} className="self-start rounded bg-orange-600 px-5 py-2 font-medium text-white disabled:opacity-50">
        {pending ? "Saving…" : "Save and start ordering"}
      </button>
    </form>
  );
}
