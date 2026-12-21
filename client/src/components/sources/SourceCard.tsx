import { useState } from "react";
import { Link } from "react-router";
import type { Source } from "@mrag/shared";

const EXCERPT_CHARS = 280;

/** PDF page chunks, and text chunks taken from a PDF page, open the original PDF at that page. */
export const isPdfSource = (s: Source) => s.modality === "pdf_page" || s.page != null;

/**
 * A cited passage: its number in the answer, where it comes from, and an excerpt.
 * Text sources link to their document; PDF sources open the original at the page.
 */
export function SourceCard({
  source,
  n,
  id,
  active,
  onOpen,
  opening,
}: {
  source: Source;
  n: number;
  id: string;
  active: boolean;
  onOpen: (documentId: string, page?: number) => void;
  opening: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const text = source.text.replace(/\s+/g, " ").trim();
  const long = text.length > EXCERPT_CHARS;
  const pdf = isPdfSource(source);

  return (
    <li
      id={id}
      className={`rounded-xl border bg-white p-3 text-sm transition ${active ? "border-brand-500 ring-2 ring-brand-50" : "border-slate-200"}`}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded bg-slate-100 text-xs font-semibold text-slate-600">
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="truncate font-medium text-slate-800">{source.filename}</span>
            {source.page != null && <span className="text-xs text-slate-500">Page {source.page}</span>}
            {source.modality === "pdf_page" && <span className="text-xs text-slate-400">PDF page</span>}
          </div>
          <p className="mt-1 text-slate-600">
            {long && !expanded ? `${text.slice(0, EXCERPT_CHARS)}…` : text}
            {long && (
              <button type="button" className="ml-1 text-xs font-medium text-brand-600 hover:underline" onClick={() => setExpanded((e) => !e)}>
                {expanded ? "Show less" : "Show more"}
              </button>
            )}
          </p>
          <div className="mt-2 flex gap-3 text-xs font-medium">
            {pdf ? (
              <button
                type="button"
                className="text-brand-600 hover:underline disabled:opacity-60"
                disabled={opening}
                onClick={() => onOpen(source.documentId, source.page)}
              >
                {opening ? "Opening…" : source.page != null ? `Open page ${source.page}` : "Open PDF"}
              </button>
            ) : null}
            <Link to={`/library/${source.documentId}`} className="text-slate-500 hover:text-slate-700 hover:underline">
              Document details
            </Link>
          </div>
        </div>
      </div>
    </li>
  );
}
