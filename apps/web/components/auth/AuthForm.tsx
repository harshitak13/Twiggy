"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { FormState } from "@/app/actions/auth";

type Props = {
  mode: "login" | "signup";
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  notice?: string;
};

export function AuthForm({ mode, action, notice }: Props) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const isSignup = mode === "signup";

  return (
    <form action={formAction} className="mx-auto mt-24 flex w-full max-w-sm flex-col gap-3 rounded-xl border p-6 shadow-sm">
      <h1 className="text-xl font-semibold">{isSignup ? "Create your Genie account" : "Log in to Genie"}</h1>
      {notice && <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">{notice}</p>}
      {isSignup && <Field label="Name" name="name" type="text" autoComplete="name" />}
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete={isSignup ? "new-password" : "current-password"}
        minLength={isSignup ? 8 : undefined}
      />
      {state?.message && <p className="text-sm text-red-600" role="alert">{state.message}</p>}
      <button disabled={pending} className="rounded bg-orange-600 py-2 font-medium text-white disabled:opacity-50">
        {pending ? "Please wait…" : isSignup ? "Sign up" : "Log in"}
      </button>
      <p className="text-sm text-neutral-600">
        {isSignup ? "Already have an account? " : "New here? "}
        <Link className="text-orange-700 underline" href={isSignup ? "/login" : "/signup"}>
          {isSignup ? "Log in" : "Sign up"}
        </Link>
      </p>
    </form>
  );
}

function Field(props: { label: string; name: string; type: string; autoComplete: string; minLength?: number }) {
  const { label, ...input } = props;
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input {...input} required className="rounded border px-3 py-2" />
    </label>
  );
}
