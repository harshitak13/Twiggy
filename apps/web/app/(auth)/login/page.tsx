import { login } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth/AuthForm";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const { expired } = await searchParams;
  return <AuthForm mode="login" action={login} notice={expired ? "Your session expired. Please log in again." : undefined} />;
}
