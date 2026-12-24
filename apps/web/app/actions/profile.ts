"use server";

import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { requireSession } from "@/lib/dal";
import type { FormState } from "./auth";

export async function saveProfile(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await requireSession();
  const budget = String(form.get("budget") ?? "").trim();
  const address = String(form.get("addressLine") ?? "").trim();
  const locality = String(form.get("locality") ?? "");

  // The API validates all of this again (ProfileUpdate); we only turn form strings into JSON types.
  const body = {
    diet: form.get("diet"),
    allergens: form.getAll("allergens"),
    defaultBudget: budget === "" ? null : Number(budget),
    city: form.get("city"),
    addressLine: address === "" ? null : address,
    // Empty means "keep my current location" (the stored point matches no locality).
    ...(locality === "" ? {} : { locality }),
  };

  const res = await apiFetch("/api/profile", { method: "PUT", token: session.jwt, body });
  if (!res.ok && res.status === 401) redirect("/login?expired=1");
  if (!res.ok) {
    const issue = res.error.issues?.[0];
    return { message: issue ? `${issue.path}: ${issue.message}` : res.error.message };
  }
  redirect("/chat");
}
