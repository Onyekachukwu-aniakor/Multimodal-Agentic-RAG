import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/AuthContext";
import { AskPanel } from "../components/chat/AskPanel";
import { Library } from "../components/library/Library";
import { Button } from "../components/ui/Button";
import { me } from "../lib/api/auth";

/** Simple home page until the chat UI (Phase 6). Loads /auth/me through the authenticated Axios instance. */
export function HomePage() {
  const { user, logout } = useAuth();
  const profile = useQuery({ queryKey: ["me"], queryFn: ({ signal }) => me(signal) });

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <span className="font-semibold">Multimodal RAG</span>
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <span>{user?.email}</span>
          <Button variant="ghost" onClick={() => void logout()}>
            Log out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-6 py-12 text-center">
        <h1 className="text-2xl font-semibold">Hi {user?.name} 👋</h1>
        <p className="mt-2 text-slate-500">
          Upload documents, then ask questions about them. Answers cite the passages they come from.
        </p>
        <div className="mt-10 space-y-6">
          <AskPanel />
          <Library />
        </div>
        <p className="mt-6 text-xs text-slate-400">
          {profile.isPending ? "Checking session…" : profile.isError ? "Couldn't load your profile." : `Member since ${new Date(profile.data.createdAt).toLocaleDateString()}`}
        </p>
      </main>
    </div>
  );
}
