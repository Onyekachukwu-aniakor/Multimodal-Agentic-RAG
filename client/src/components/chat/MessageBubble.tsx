import { useState } from "react";
import { sourceTitle, splitCitations } from "../../lib/citations";
import type { ChatTurn } from "../../hooks/useChatStream";
import { SourceList, sourceElementId } from "../sources/SourceList";
import { FeedbackBar } from "./FeedbackBar";

/** Answer text with its [n] markers as buttons that highlight and scroll to source card n. */
function AnswerText({ turn, onCite }: { turn: ChatTurn; onCite: (n: number) => void }) {
  const sources = turn.sources ?? [];
  return (
    <div className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
      {splitCitations(turn.content, sources.length).map((part, i) =>
        part.type === "text" ? (
          <span key={i}>{part.text}</span>
        ) : (
          <button
            key={i}
            type="button"
            onClick={() => onCite(part.n)}
            aria-label={`Source ${part.n}: ${sourceTitle(sources[part.n - 1]!)}`}
            className="mx-0.5 inline-flex h-4 min-w-4 -translate-y-1 items-center justify-center rounded bg-brand-50 px-1 text-[10px] font-semibold text-brand-700 hover:bg-brand-500 hover:text-white"
          >
            {part.n}
          </button>
        ),
      )}
    </div>
  );
}

/** `threadId` is null until the conversation exists; answers can be rated once it does. */
export function MessageBubble({ turn, threadId }: { turn: ChatTurn; threadId: string | null }) {
  const [active, setActive] = useState<number | null>(null);

  if (turn.role === "user") {
    return (
      <li className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm text-white">{turn.content}</p>
      </li>
    );
  }
  if (turn.stopped) {
    return <li className="text-xs italic text-slate-400">You stopped this answer.</li>;
  }

  function cite(n: number) {
    setActive(n);
    document.getElementById(sourceElementId(turn.id, n))?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }

  return (
    <li className="max-w-full">
      <AnswerText turn={turn} onCite={cite} />
      {turn.sources && turn.sources.length > 0 && <SourceList messageId={turn.id} sources={turn.sources} active={active} />}
      {threadId && <FeedbackBar threadId={threadId} messageId={turn.id} initial={turn.feedback} />}
    </li>
  );
}
