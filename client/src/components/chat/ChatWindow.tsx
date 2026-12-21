import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { MAX_THREAD_TURNS } from "@mrag/shared";
import { useChatStream, type ChatTurn, type SendResult } from "../../hooks/useChatStream";
import type { PendingImage } from "../../lib/images";
import { threadKeys } from "../../hooks/useThreads";
import { Composer } from "./Composer";
import { AnswerMarkdown } from "./Markdown";
import { MessageBubble } from "./MessageBubble";
import { StepIndicator } from "./StepIndicator";

/**
 * One conversation: the transcript, the streaming answer and the question box.
 * Mounted once per thread (keyed by the parent), so its state starts from `initialTurns`.
 */
export function ChatWindow({
  threadId,
  initialTurns,
  scope,
  onScopeChange,
  emptyState,
  onThreadCreated,
}: {
  threadId: string | null;
  initialTurns?: ChatTurn[];
  scope: string[];
  onScopeChange: (ids: string[]) => void;
  emptyState?: ReactNode;
  onThreadCreated?: (result: NonNullable<SendResult>, question: string) => void;
}) {
  const qc = useQueryClient();
  const chat = useChatStream({ threadId, initialTurns });
  const bottom = useRef<HTMLDivElement>(null);
  const questions = chat.turns.filter((t) => t.role === "user").length;
  const full = questions >= MAX_THREAD_TURNS;

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [chat.turns.length, chat.draft, chat.pending]);

  async function send(question: string, images: PendingImage[]) {
    const result = await chat.send(question, { documentIds: scope, images });
    void qc.invalidateQueries({ queryKey: threadKeys.list });
    if (chat.threadId) void qc.invalidateQueries({ queryKey: threadKeys.detail(chat.threadId) });
    if (result && !chat.threadId) onThreadCreated?.(result, question);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6">
          {chat.turns.length === 0 && !chat.pending ? (
            emptyState
          ) : (
            <ol className="space-y-6" aria-label="Conversation" aria-live="polite">
              {chat.turns.map((turn) => (
                <MessageBubble key={turn.id} turn={turn} threadId={chat.threadId} />
              ))}
              {chat.pending && (
                <li className="space-y-2">
                  {chat.draft && <AnswerMarkdown text={chat.draft} className="text-sm leading-6 text-slate-500" />}
                  <StepIndicator step={chat.step} />
                </li>
              )}
            </ol>
          )}
          {chat.error && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {chat.error.message}
            </p>
          )}
          <div ref={bottom} />
        </div>
      </div>
      <div className="border-t border-slate-200 bg-slate-50 px-4 py-3">
        <div className="mx-auto w-full max-w-3xl">
          {full && (
            <p className="mb-2 text-xs text-slate-500">
              This conversation has reached {MAX_THREAD_TURNS} questions.{" "}
              <Link to="/chat" className="font-medium text-brand-600 hover:underline">
                Start a new one
              </Link>{" "}
              to keep asking.
            </p>
          )}
          <Composer
            pending={chat.pending}
            disabled={full}
            placeholder={chat.turns.length ? "Ask a follow-up…" : "Ask about your documents, or paste an image…"}
            scope={scope}
            onScopeChange={onScopeChange}
            onSend={(q, images) => void send(q, images)}
            onStop={chat.stop}
          />
        </div>
      </div>
    </div>
  );
}
