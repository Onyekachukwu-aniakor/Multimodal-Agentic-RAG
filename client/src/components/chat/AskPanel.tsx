import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { CHAT_MESSAGE_MAX, type ChatResponse, type Source } from "@mrag/shared";
import { sendChat } from "../../lib/api/chat";
import { toClientError } from "../../lib/http/errors";
import { Button } from "../ui/Button";

function sourceLabel(s: Source) {
  return s.page != null ? `${s.filename}, page ${s.page}` : s.filename;
}

function snippet(text: string, max = 220) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Minimal Phase 3 question box: ask, get an answer with [n] citations and the cited sources. The full chat UI is Phase 6. */
export function AskPanel() {
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<{ question: string; response: ChatResponse } | null>(null);
  const ask = useMutation({
    mutationFn: (question: string) => sendChat({ message: question, ...(result ? { threadId: result.response.threadId } : {}) }),
    onSuccess: (response, question) => setResult({ question, response }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const question = message.trim();
    if (question && !ask.isPending) ask.mutate(question);
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm">
      <h2 className="font-semibold">Ask your documents</h2>
      <form onSubmit={onSubmit} className="mt-3 flex gap-2">
        <label htmlFor="ask" className="sr-only">
          Question
        </label>
        <input
          id="ask"
          value={message}
          maxLength={CHAT_MESSAGE_MAX}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What does the report say about revenue?"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
        />
        <Button type="submit" loading={ask.isPending} disabled={!message.trim()}>
          Ask
        </Button>
      </form>

      {ask.isError && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {toClientError(ask.error).message}
        </p>
      )}

      {result && (
        <div className="mt-5" aria-live="polite">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{result.question}</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{result.response.answer}</p>
          {result.response.sources.length > 0 && (
            <ol className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              {result.response.sources.map((s, i) => (
                <li key={s.chunkId} className="text-sm">
                  <span className="font-medium text-slate-700">
                    [{i + 1}] {sourceLabel(s)}
                  </span>
                  <p className="text-slate-500">{snippet(s.text)}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
