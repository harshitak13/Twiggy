import Link from "next/link";
import { logout } from "@/app/actions/auth";

export function NavBar({ email }: { email: string }) {
  return (
    <nav className="flex items-center gap-4 border-b px-4 py-2 text-sm">
      <span className="font-semibold text-orange-700">Twiggy Genie</span>
      <Link href="/chat">Chat</Link>
      <Link href="/orders">Orders</Link>
      <Link href="/profile">Profile</Link>
      <span className="ml-auto text-neutral-500">{email}</span>
      <form action={logout}>
        <button className="text-neutral-600 underline">Log out</button>
      </form>
    </nav>
  );
}
