import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { FEEDBACK_COMMENT_MAX, type FeedbackDto, type FeedbackRating } from "@mrag/shared";
import { threadKeys } from "../../hooks/useThreads";
import { sendFeedback } from "../../lib/api/feedback";
import { toClientError } from "../../lib/http/errors";
import { Button } from "../ui/Button";

function Thumb({ down = false }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`size-4 ${down ? "rotate-180" : ""}`} aria-hidden>
      <path d="M2 9.5A1.5 1.5 0 0 1 3.5 8H5v9H3.5A1.5 1.5 0 0 1 2 15.5v-6ZM6.5 17V8.2l3.3-5.4a1.3 1.3 0 0 1 2.4.9L11.6 7H16a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 15 17H6.5Z" />
    </svg>
  );
}

/**
 * "Was this helpful?" under an answer. A thumbs down asks what was wrong (optional).
 * Rating again replaces the earlier rating.
 */
export function FeedbackBar({ threadId, messageId, initial }: { threadId: string; messageId: string; initial?: FeedbackDto }) {
  const qc = useQueryClient();
  const [current, setCurrent] = useState<FeedbackDto | undefined>(initial);
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState(initial?.comment ?? "");
  /** Shown after the user rates in this session (not for ratings loaded with the thread). */
  const [note, setNote] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: { rating: FeedbackRating; comment?: string }) => sendFeedback({ threadId, messageId, ...input }),
    onSuccess: (res) => {
      setCurrent(res.feedback);
      void qc.invalidateQueries({ queryKey: threadKeys.detail(threadId) });
    },
  });

  function rate(rating: FeedbackRating) {
    if (save.isPending) return;
    setNote(null);
    if (current?.rating === rating) {
      if (rating === "down") setAsking(true);
      return;
    }
    save.mutate(
      { rating },
      {
        onSuccess: () => {
          setAsking(rating === "down");
          if (rating === "up") setNote("Thanks for the feedback.");
        },
      },
    );
  }

  function submitComment(e: FormEvent) {
    e.preventDefault();
    const text = comment.trim();
    save.mutate(
      { rating: "down", ...(text ? { comment: text } : {}) },
      {
        onSuccess: () => {
          setAsking(false);
          setNote(text ? "Thanks, your note was saved." : "Thanks for the feedback.");
        },
      },
    );
  }

  const thumbClass = (on: boolean) =>
    `rounded-md p-1.5 transition disabled:opacity-60 ${on ? "bg-slate-200 text-slate-900" : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"}`;

  return (
    <div className="mt-2">
      <div className="flex items-center gap-1 text-xs text-slate-400">
        <span className="mr-1">Was this helpful?</span>
        <button type="button" aria-label="Good answer" aria-pressed={current?.rating === "up"} disabled={save.isPending} onClick={() => rate("up")} className={thumbClass(current?.rating === "up")}>
          <Thumb />
        </button>
        <button type="button" aria-label="Bad answer" aria-pressed={current?.rating === "down"} disabled={save.isPending} onClick={() => rate("down")} className={thumbClass(current?.rating === "down")}>
          <Thumb down />
        </button>
        {note && <span role="status">{note}</span>}
      </div>

      {asking && (
        <form onSubmit={submitComment} className="mt-2 max-w-xl space-y-2">
          <label htmlFor={`feedback-${messageId}`} className="block text-xs font-medium text-slate-600">
            What was wrong? (optional)
          </label>
          <textarea
            id={`feedback-${messageId}`}
            rows={2}
            value={comment}
            maxLength={FEEDBACK_COMMENT_MAX}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Wrong facts, missing information, wrong source…"
            className="block w-full resize-none rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={save.isPending}>
              Send feedback
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAsking(false);
                setNote("Thanks for the feedback.");
              }}
            >
              Skip
            </Button>
          </div>
        </form>
      )}

      {save.isError && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          Couldn't save your feedback: {toClientError(save.error).message}
        </p>
      )}
    </div>
  );
}
