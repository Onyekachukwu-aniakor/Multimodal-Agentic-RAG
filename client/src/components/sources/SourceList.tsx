import type { Source } from "@mrag/shared";
import { useOpenDocument } from "../../hooks/useDocuments";
import { SourceCard } from "./SourceCard";

export const sourceElementId = (messageId: string, n: number) => `source-${messageId}-${n}`;

/** The sources an answer cites; card n is marker [n]. */
export function SourceList({ messageId, sources, active }: { messageId: string; sources: Source[]; active: number | null }) {
  const file = useOpenDocument();
  return (
    <div className="mt-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Sources</h3>
      <ol className="mt-2 grid gap-2">
        {sources.map((s, i) => (
          <SourceCard
            key={s.chunkId}
            id={sourceElementId(messageId, i + 1)}
            source={s}
            n={i + 1}
            active={active === i + 1}
            onOpen={(documentId, page) => void file.open(documentId, page)}
            opening={file.opening === s.documentId}
          />
        ))}
      </ol>
      {file.error && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          Couldn't open the file: {file.error}
        </p>
      )}
    </div>
  );
}
