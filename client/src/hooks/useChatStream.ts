import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatStep, Source, TranscriptMessage } from "@mrag/shared";
import { toClientError, type ClientError } from "../lib/http/errors";
import type { PendingImage } from "../lib/images";
import { streamChat } from "../lib/http/stream";

export type ChatTurn = Pick<TranscriptMessage, "id" | "role" | "content" | "feedback"> & {
  sources?: Source[];
  /** Attached images: saved ones by id (served by the thread), just-sent ones with a local preview `src`. */
  images?: { id: string; src?: string }[];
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
    async (message: string, opts?: { documentIds?: string[]; images?: PendingImage[] }): Promise<SendResult> => {
      if (pending) return null;
      const abort = new AbortController();
      abortRef.current = abort;
      stoppedRef.current = false;
      setPending(true);
      setError(null);
      setDraft("");
      setStep(null);
      const images = opts?.images ?? [];
      const userTurn: ChatTurn = {
        id: `local-${Date.now()}`,
        role: "user",
        content: message,
        ...(images.length ? { images: images.map((img, i) => ({ id: `local-${i}`, src: img.previewUrl })) } : {}),
      };
      let current = [...turns, userTurn];
      setTurns(current);
      let sources: Source[] = [];
      let result: SendResult = null;
      try {
        await streamChat(
          {
            message,
            ...(threadId ? { threadId } : {}),
            ...(opts?.documentIds?.length ? { documentIds: opts.documentIds } : {}),
            ...(images.length ? { images: images.map(({ mediaType, data }) => ({ mediaType, data })) } : {}),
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
