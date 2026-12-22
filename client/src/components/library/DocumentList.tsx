import { Link } from "react-router";
import type { DocumentDto } from "@mrag/shared";
import { formatBytes, formatDate } from "../../lib/format";
import { ConfirmButton } from "../ui/ConfirmButton";
import { ProgressBadge } from "./ProgressBadge";

const KIND_LABEL: Record<DocumentDto["kind"], string> = { text: "Text", pdf: "PDF", image: "Image", audio: "Audio", video: "Video" };

/** The documents table: name, details, processing status, and actions. */
export function DocumentList({
  documents,
  onDelete,
  deletingId,
}: {
  documents: DocumentDto[];
  onDelete: (doc: DocumentDto) => void;
  deletingId: string | null;
}) {
  return (
    <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-surface" aria-label="Documents">
      {documents.map((doc) => (
        <li key={doc.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <span className="w-12 shrink-0 rounded bg-slate-100 py-0.5 text-center text-[11px] font-semibold uppercase text-slate-500">
            {KIND_LABEL[doc.kind]}
          </span>
          <div className="min-w-0 flex-1">
            <Link to={`/library/${doc.id}`} className="block truncate text-sm font-medium text-slate-900 hover:text-brand-ink-strong hover:underline">
              {doc.filename}
            </Link>
            <p className="text-xs text-slate-500">
              {formatBytes(doc.sizeBytes)}
              {doc.pageCount ? ` · ${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}` : ""}
              {` · ${formatDate(doc.createdAt)}`}
            </p>
            {doc.status === "failed" && doc.error && <p className="mt-0.5 text-xs text-red-600">{doc.error}</p>}
          </div>
          <ProgressBadge doc={doc} />
          <div className="flex shrink-0 items-center gap-1">
            {doc.status === "ready" && (
              <Link
                to={`/chat?doc=${doc.id}`}
                className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-50"
                aria-label={`Ask about ${doc.filename}`}
              >
                Ask
              </Link>
            )}
            <ConfirmButton
              label="Delete"
              confirmLabel="Delete"
              ariaLabel={`Delete ${doc.filename}`}
              loading={deletingId === doc.id}
              onConfirm={() => onDelete(doc)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
