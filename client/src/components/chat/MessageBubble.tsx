import { useCallback, useState } from "react";
import { sourceTitle } from "../../lib/citations";
import type { ChatTurn } from "../../hooks/useChatStream";
import { AuthedImage } from "../media/AuthedImage";
import { SourceList, sourceElementId } from "../sources/SourceList";
import { Lightbox } from "../ui/Lightbox";
import { FeedbackBar } from "./FeedbackBar";
import { AnswerMarkdown } from "./Markdown";

/** Answer Markdown with its [n] markers as buttons that highlight and scroll to source card n. */
function AnswerText({ turn, onCite }: { turn: ChatTurn; onCite: (n: number) => void }) {
  const sources = turn.sources;
  const citeLabel = useCallback((n: number) => `Source ${n}: ${sourceTitle(sources![n - 1]!)}`, [sources]);
  return (
    <AnswerMarkdown
      text={turn.content}
      sourceCount={sources?.length ?? 0}
      citeLabel={citeLabel}
      onCite={onCite}
      className="text-sm leading-6 text-slate-800"
    />
  );
}

/** An image attached to a question: the local preview right after sending, then the saved copy. */
function AttachedImage({ image, threadId, n }: { image: NonNullable<ChatTurn["images"]>[number]; threadId: string | null; n: number }) {
  const [open, setOpen] = useState(false);
  const alt = `Attached image ${n}`;
  const path = threadId ? `/threads/${threadId}/images/${image.id}` : undefined;
  const view = (className: string) =>
    image.src ? <img src={image.src} alt={alt} className={className} /> : path ? <AuthedImage path={path} alt={alt} className={className} /> : null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`View attached image ${n}`} className="overflow-hidden rounded-xl">
        {view("block h-28 w-28 object-cover")}
      </button>
      {open && (
        <Lightbox label={alt} onClose={() => setOpen(false)}>
          {view("min-h-40 min-w-40")}
        </Lightbox>
      )}
    </>
  );
}

/** `threadId` is null until the conversation exists; answers can be rated once it does. */
export function MessageBubble({ turn, threadId }: { turn: ChatTurn; threadId: string | null }) {
  const [active, setActive] = useState<number | null>(null);
  const cite = useCallback(
    (n: number) => {
      setActive(n);
      document.getElementById(sourceElementId(turn.id, n))?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    },
    [turn.id],
  );

  if (turn.role === "user") {
    return (
      <li className="flex flex-col items-end gap-1.5">
        {turn.images?.length ? (
          <div className="flex flex-wrap justify-end gap-1.5">
            {turn.images.map((img, i) => (
              <AttachedImage key={img.id} image={img} threadId={threadId} n={i + 1} />
            ))}
          </div>
        ) : null}
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm text-white">{turn.content}</p>
      </li>
    );
  }
  if (turn.stopped) {
    return <li className="text-xs italic text-slate-400">You stopped this answer.</li>;
  }

  return (
    <li className="max-w-full">
      <AnswerText turn={turn} onCite={cite} />
      {turn.sources && turn.sources.length > 0 && <SourceList messageId={turn.id} sources={turn.sources} active={active} />}
      {threadId && <FeedbackBar threadId={threadId} messageId={turn.id} initial={turn.feedback} />}
    </li>
  );
}
