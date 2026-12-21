import type { ChatStep } from "@mrag/shared";

const STEP_LABEL: Record<ChatStep, string> = {
  search: "Searching your documents…",
  grade: "Checking what's relevant…",
  rewrite: "Trying other words…",
  answer: "Writing the answer…",
  check: "Checking the answer…",
  retry: "Rewriting the answer…",
};

/** What the agent is doing while the answer streams. */
export function StepIndicator({ step }: { step: ChatStep | null }) {
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-slate-500">
      <span className="flex gap-0.5" aria-hidden>
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="size-1.5 animate-bounce rounded-full bg-brand-500" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
      {step ? STEP_LABEL[step] : "Thinking…"}
    </p>
  );
}
