import { Link, NavLink, useNavigate } from "react-router";
import { useDeleteThread, useThreads } from "../../hooks/useThreads";
import { formatDate } from "../../lib/format";
import { toClientError } from "../../lib/http/errors";
import { ConfirmButton } from "../ui/ConfirmButton";

/** The conversation list: newest first, with "New chat" and delete. */
export function ThreadSidebar({ activeId }: { activeId: string | null }) {
  const threads = useThreads();
  const remove = useDeleteThread();
  const navigate = useNavigate();

  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-col">
      <div className="p-3">
        <Link
          to="/chat"
          className="flex w-full items-center justify-center rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          New chat
        </Link>
      </div>
      {remove.isError && (
        <p role="alert" className="mx-3 mb-2 rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-700">
          {toClientError(remove.error).message}
        </p>
      )}
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {threads.isPending && <li className="px-2 py-1.5 text-xs text-slate-400">Loading…</li>}
        {threads.isError && <li className="px-2 py-1.5 text-xs text-red-600">Couldn't load conversations.</li>}
        {threads.data?.length === 0 && <li className="px-2 py-1.5 text-xs text-slate-400">No conversations yet.</li>}
        {threads.data?.map((t) => (
          <li key={t.id} className="flex items-center gap-1">
            <NavLink
              to={`/chat/${t.id}`}
              className={({ isActive }) =>
                `min-w-0 flex-1 rounded-lg px-2 py-1.5 text-sm ${isActive ? "bg-surface font-medium text-slate-900 shadow-xs" : "text-slate-600 hover:bg-surface/70"}`
              }
            >
              <span className="block truncate">{t.title}</span>
              <span className="block text-[11px] text-slate-400">{formatDate(t.lastMessageAt)}</span>
            </NavLink>
            <span className="text-slate-400">
              <ConfirmButton
                label="Delete"
                confirmLabel="Delete"
                ariaLabel={`Delete conversation ${t.title}`}
                loading={remove.isPending && remove.variables === t.id}
                onConfirm={() => remove.mutate(t.id, { onSuccess: () => t.id === activeId && void navigate("/chat") })}
              >
                ✕
              </ConfirmButton>
            </span>
          </li>
        ))}
      </ul>
    </nav>
  );
}
