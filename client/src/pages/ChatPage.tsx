import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { ThreadDetailResponse, ThreadDto } from "@mrag/shared";
import { useAuth } from "../auth/AuthContext";
import { ChatWindow } from "../components/chat/ChatWindow";
import { ThreadSidebar } from "../components/chat/ThreadSidebar";
import type { ChatTurn, SendResult } from "../hooks/useChatStream";
import { useDocuments } from "../hooks/useDocuments";
import { threadKeys, useThread } from "../hooks/useThreads";
import { toClientError } from "../lib/http/errors";

/** /chat (new conversation) and /chat/:threadId. `?doc=<id>` starts with the search limited to that document. */
export function ChatPage() {
  const { threadId = null } = useParams();
  const [params] = useSearchParams();
  const [scope, setScope] = useState<string[]>(() => params.getAll("doc"));
  const navigate = useNavigate();
  const qc = useQueryClient();

  /** The first answer created the thread: cache its transcript, then move to its URL (no refetch flash). */
  function onThreadCreated(result: NonNullable<SendResult>, question: string) {
    const now = new Date().toISOString();
    const detail: ThreadDetailResponse = {
      thread: { id: result.threadId, title: question.slice(0, 80), turnCount: 1, lastMessageAt: now, createdAt: now },
      messages: result.turns.filter((t) => !t.stopped).map((t) => ({ ...t, createdAt: now })),
    };
    qc.setQueryData(threadKeys.detail(result.threadId), detail);
    // Show it in the sidebar now; the list refetch (ChatWindow) brings the server's copy.
    qc.setQueryData<ThreadDto[]>(threadKeys.list, (threads) => [detail.thread, ...(threads ?? []).filter((t) => t.id !== result.threadId)]);
    void navigate(`/chat/${result.threadId}`, { replace: true });
  }

  return (
    <>
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-100/60 md:flex">
        <ThreadSidebar activeId={threadId} />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {threadId ? (
          <ThreadView key={threadId} threadId={threadId} scope={scope} onScopeChange={setScope} />
        ) : (
          <ChatWindow key="new" threadId={null} scope={scope} onScopeChange={setScope} emptyState={<Welcome />} onThreadCreated={onThreadCreated} />
        )}
      </main>
    </>
  );
}

function ThreadView({ threadId, scope, onScopeChange }: { threadId: string; scope: string[]; onScopeChange: (ids: string[]) => void }) {
  const thread = useThread(threadId);
  if (thread.isPending) {
    return (
      <p role="status" className="p-8 text-center text-sm text-slate-400">
        Loading conversation…
      </p>
    );
  }
  if (thread.isError) {
    const err = toClientError(thread.error);
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-slate-600">{err.code === "NOT_FOUND" ? "This conversation doesn't exist any more." : err.message}</p>
        <Link to="/chat" className="mt-2 inline-block text-sm font-medium text-brand-ink hover:underline">
          Start a new conversation
        </Link>
      </div>
    );
  }
  const turns: ChatTurn[] = thread.data.messages;
  return <ChatWindow threadId={threadId} initialTurns={turns} scope={scope} onScopeChange={onScopeChange} />;
}

function Welcome() {
  const { user } = useAuth();
  const documents = useDocuments();
  const ready = documents.data?.filter((d) => d.status === "ready").length ?? 0;
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Hi {user?.name}, what would you like to know?</h1>
      <p className="mt-2 text-sm text-slate-500">
        {documents.isPending
          ? "Answers come from your documents and cite the passages they use."
          : ready > 0
            ? `Ask about your ${ready} document${ready === 1 ? "" : "s"}. Answers cite the passages they use.`
            : "You have no documents ready yet."}
      </p>
      {!documents.isPending && ready === 0 && (
        <Link to="/library" className="mt-4 inline-block text-sm font-semibold text-brand-ink hover:underline">
          Upload documents in the Library
        </Link>
      )}
    </div>
  );
}
