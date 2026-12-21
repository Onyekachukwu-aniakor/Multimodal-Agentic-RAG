import { useState, type FormEvent } from "react";
import { CHAT_MESSAGE_MAX, type ChatStep, type Source } from "@mrag/shared";
import { useChatStream } from "../../hooks/useChatStream";
import { Button } from "../ui/Button";

const STEP_LABEL: Record<ChatStep, string> = {
  search: "Searching your documents…",
  grade: "Checking what's relevant…",
  rewrite: "Trying other words…",
  answer: "Writing the answer…",
  check: "Checking the answer…",
  retry: "Rewriting the answer…",
};

function sourceLabel(s: Source) {
  return s.page != null ? `${s.filename}, page ${s.page}` : s.filename;
}

function snippet(text: string, max = 220) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Minimal streaming conversation (Phase 5). The full chat UI, with the thread list, is Phase 6. */
export function AskPanel() {
  const [message, setMessage] = useState("");
  const chat = useChatStream();

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const question = message.trim();
    if (!question || chat.pending) return;
    setMessage("");
    void chat.send(question);
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-semibold">Ask your documents</h2>
        {chat.turns.length > 0 && (
          <Button variant="ghost" onClick={chat.reset}>
            New conversation
          </Button>
        )}
      </div>

      {chat.turns.length > 0 && (
        <ol className="mt-4 space-y-4" aria-live="polite">
          {chat.turns.map((turn) =>
            turn.role === "user" ? (
              <li key={turn.id} className="text-xs font-medium uppercase tracking-wide text-slate-400">
                {turn.content}
              </li>
            ) : (
              <li key={turn.id}>
                <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">{turn.content}</p>
                {turn.sources && turn.sources.length > 0 && (
                  <ol className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                    {turn.sources.map((s, i) => (
                      <li key={s.chunkId} className="text-sm">
                        <span className="font-medium text-slate-700">
                          [{i + 1}] {sourceLabel(s)}
                        </span>
                        <p className="text-slate-500">{snippet(s.text)}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ),
          )}
          {chat.pending && (
            <li>
              {chat.draft && <p className="whitespace-pre-wrap text-sm leading-6 text-slate-500">{chat.draft}</p>}
              <p role="status" className="mt-1 text-xs text-slate-400">
                {chat.step ? STEP_LABEL[chat.step] : "Thinking…"}
              </p>
            </li>
          )}
        </ol>
      )}

      {chat.error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {chat.error.message}
        </p>
      )}

      <form onSubmit={onSubmit} className="mt-4 flex gap-2">
        <label htmlFor="ask" className="sr-only">
          Question
        </label>
        <input
          id="ask"
          value={message}
          maxLength={CHAT_MESSAGE_MAX}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={chat.turns.length ? "Ask a follow-up…" : "What does the report say about revenue?"}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
        />
        <Button type="submit" loading={chat.pending} disabled={!message.trim()}>
          Ask
        </Button>
      </form>
    </section>
  );
}
