import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatStep, Source, TranscriptMessage } from "@mrag/shared";
import { toClientError, type ClientError } from "../lib/http/errors";
import { streamChat } from "../lib/http/stream";

export type ChatTurn = Pick<TranscriptMessage, "id" | "role" | "content" | "feedback"> & {
  sources?: Source[];
  /** The user stopped this answer before it finished. */
  stopped?: boolean;
};

export type SendResult = { threadId: string; turns: ChatTurn[] } | null;

/**
 * One conversation over POST /chat/stream. `draft` is the agent's text as it streams; a `search`
 * or `retry` step means it wasn't the answer, so it's cleared. `done.answer` (with citation
 * markers) replaces it in the transcript.
 */
export function useChatStream(opts: { threadId?: string | null; initialTurns?: ChatTurn[] } = {}) {
  const [threadId, setThreadId] = useState<string | null>(opts.threadId ?? null);
  const [turns, setTurns] = useState<ChatTurn[]>(opts.initialTurns ?? []);
  const [draft, setDraft] = useState("");
  const [step, setStep] = useState<ChatStep | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Resolves with the thread and its turns once the answer is done, or null if it failed or was stopped. */
  const send = useCallback(
    async (message: string, scope?: { documentIds?: string[] }): Promise<SendResult> => {
      if (pending) return null;
      const abort = new AbortController();
      abortRef.current = abort;
      stoppedRef.current = false;
      setPending(true);
      setError(null);
      setDraft("");
      setStep(null);
      const userTurn: ChatTurn = { id: `local-${Date.now()}`, role: "user", content: message };
      let current = [...turns, userTurn];
      setTurns(current);
      let sources: Source[] = [];
      let result: SendResult = null;
      try {
        await streamChat(
          {
            message,
            ...(threadId ? { threadId } : {}),
            ...(scope?.documentIds?.length ? { documentIds: scope.documentIds } : {}),
          },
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
                case "sources":
                  sources = event.data.sources;
                  break;
                case "done":
                  current = [...current, { id: event.data.messageId, role: "assistant", content: event.data.answer, sources }];
                  setThreadId(event.data.threadId);
                  setTurns(current);
                  result = { threadId: event.data.threadId, turns: current };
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
        if (stoppedRef.current) setTurns((t) => [...t, { id: `stopped-${Date.now()}`, role: "assistant", content: "", stopped: true }]);
        setDraft("");
        setStep(null);
        setPending(false);
      }
      return result;
    },
    [pending, threadId, turns],
  );

  /** Stops reading the answer. */
  const stop = useCallback(() => {
    stoppedRef.current = true;
    abortRef.current?.abort();
  }, []);

  return { threadId, turns, draft, step, pending, error, send, stop };
}
