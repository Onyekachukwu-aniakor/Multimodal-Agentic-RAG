import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatStep, Source, TranscriptMessage } from "@mrag/shared";
import { toClientError, type ClientError } from "../lib/http/errors";
import { streamChat } from "../lib/http/stream";

export type ChatTurn = Pick<TranscriptMessage, "id" | "role" | "content"> & { sources?: Source[] };

/**
 * One conversation over POST /chat/stream. `draft` is the agent's text as it streams; a `search`
 * or `retry` step means it wasn't the answer, so it's cleared. `done.answer` (with citation
 * markers) replaces it in the transcript.
 */
export function useChatStream() {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [step, setStep] = useState<ChatStep | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Sources arrive just before `done`, which adds the assistant turn. */
  const sourcesRef = useRef<Source[]>([]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (message: string) => {
      if (pending) return;
      const abort = new AbortController();
      abortRef.current = abort;
      setPending(true);
      setError(null);
      setDraft("");
      setStep(null);
      setTurns((t) => [...t, { id: `local-${Date.now()}`, role: "user", content: message }]);
      try {
        await streamChat(
          { message, ...(threadId ? { threadId } : {}) },
          {
            signal: abort.signal,
            onEvent: (event) => {
              switch (event.type) {
                case "token":
                  setDraft((d) => d + event.data.text);
                  break;
                case "step":
                  setStep(event.data.name);
                  if (event.data.name === "search" || event.data.name === "retry") setDraft("");
                  break;
                case "done":
                  setThreadId(event.data.threadId);
                  setTurns((t) => [...t, { id: event.data.messageId, role: "assistant", content: event.data.answer, sources: sourcesRef.current }]);
                  break;
                case "sources":
                  sourcesRef.current = event.data.sources;
                  break;
                case "error":
                  setError({ code: event.data.code as ClientError["code"], message: event.data.message });
                  break;
              }
            },
          },
        );
      } catch (err) {
        if (!abort.signal.aborted) setError(toClientError(err));
      } finally {
        sourcesRef.current = [];
        setDraft("");
        setStep(null);
        setPending(false);
      }
    },
    [pending, threadId],
  );

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setThreadId(null);
    setTurns([]);
    setDraft("");
    setStep(null);
    setPending(false);
    setError(null);
  }, []);

  return { threadId, turns, draft, step, pending, error, send, reset };
}
