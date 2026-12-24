import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { NavBar } from "@/components/layout/NavBar";
import { requireSession } from "@/lib/dal";

export default async function ChatPage() {
  const session = await requireSession();
  return (
    <div className="flex h-dvh flex-col">
      <NavBar email={session.email} />
      <ChatWorkspace />
    </div>
  );
}
