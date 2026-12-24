"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { apiFetch } from "@/lib/api";
import { clearSession, getSession, setSession } from "@/lib/session";

// Server Actions run on the web server, so the API's session JWT and the MCP token are created and
// stored here and never pass through the browser (DECISIONS.md D25).

export type FormState = { message: string } | undefined;

const AuthResponse = z.object({ token: z.string(), user: z.object({ email: z.string() }) });
const TokenResponse = z.object({ id: z.string(), token: z.string() });

export async function signup(_prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiFetch("/api/auth/signup", {
    method: "POST",
    body: { name: form.get("name"), email: form.get("email"), password: form.get("password") },
  });
  if (!res.ok) return { message: firstIssue(res.error) };
  const failure = await startSession(AuthResponse.parse(res.data));
  if (failure) return failure;
  redirect("/profile?welcome=1"); // a new user picks diet and allergens before ordering anything
}

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiFetch("/api/auth/login", {
    method: "POST",
    body: { email: form.get("email"), password: form.get("password") },
  });
  if (!res.ok) return { message: firstIssue(res.error) };
  const failure = await startSession(AuthResponse.parse(res.data));
  if (failure) return failure;
  redirect("/chat");
}

export async function logout(): Promise<void> {
  const session = await getSession();
  // Revoke this login's MCP token so a stolen copy of the cookie stops working at the API too.
  if (session) await apiFetch(`/api/tokens/${session.mcpTokenId}`, { method: "DELETE", token: session.jwt });
  await clearSession();
  redirect("/login");
}

/** Every login gets its own MCP token, so logout can revoke exactly that one. */
async function startSession(auth: z.infer<typeof AuthResponse>): Promise<FormState> {
  const res = await apiFetch("/api/tokens", { method: "POST", token: auth.token, body: { label: "genie-web" } });
  if (!res.ok) return { message: `Logged in, but could not create the Genie token: ${res.error.message}` };
  const mcp = TokenResponse.parse(res.data);
  await setSession({ jwt: auth.token, mcpToken: mcp.token, mcpTokenId: mcp.id, email: auth.user.email });
  return undefined;
}

// The API answers validation errors with a list of issues; the first one is the useful sentence.
function firstIssue(error: { message: string; issues?: Array<{ path: string; message: string }> }): string {
  const issue = error.issues?.[0];
  return issue ? `${issue.path}: ${issue.message}` : error.message;
}
