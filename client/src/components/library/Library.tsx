import { useRef } from "react";
import { SUPPORTED_UPLOAD_EXTENSIONS, type DocumentDto } from "@mrag/shared";
import { useDeleteDocument, useDocuments, useUpload } from "../../hooks/useDocuments";
import { toClientError } from "../../lib/http/errors";
import { Button } from "../ui/Button";

const STATUS_STYLE: Record<DocumentDto["status"], string> = {
  uploaded: "bg-slate-100 text-slate-600",
  processing: "bg-amber-50 text-amber-700",
  ready: "bg-emerald-50 text-emerald-700",
  failed: "bg-red-50 text-red-700",
  deleting: "bg-slate-100 text-slate-500",
};

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function StatusBadge({ doc }: { doc: DocumentDto }) {
  const { stage, done, total } = doc.progress;
  const label =
    doc.status === "processing" && total > 0 ? `${stage} ${done}/${total}` : doc.status === "processing" ? stage : doc.status;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[doc.status]}`}>{label}</span>;
}

/** Minimal Phase 2 library: upload, watch processing, delete. The full UI comes in Phase 6. */
export function Library() {
  const input = useRef<HTMLInputElement>(null);
  const documents = useDocuments();
  const upload = useUpload();
  const remove = useDeleteDocument();

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold">Your documents</h2>
          <p className="text-sm text-slate-500">Text, Markdown, Word and PDF files for now.</p>
        </div>
        <input
          ref={input}
          type="file"
          className="hidden"
          accept={SUPPORTED_UPLOAD_EXTENSIONS.join(",")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = "";
          }}
        />
        <Button onClick={() => input.current?.click()} loading={upload.isPending}>
          {upload.isPending ? (upload.progress !== null ? `Uploading ${Math.round(upload.progress)}%` : "Preparing…") : "Upload"}
        </Button>
      </div>

      {upload.isError && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {toClientError(upload.error).message}
        </p>
      )}

      <ul className="mt-5 divide-y divide-slate-100">
        {documents.isPending && <li className="py-3 text-sm text-slate-400">Loading…</li>}
        {documents.data?.length === 0 && <li className="py-3 text-sm text-slate-400">No documents yet. Upload one to get started.</li>}
        {documents.data?.map((doc) => (
          <li key={doc.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{doc.filename}</p>
              <p className="text-xs text-slate-500">
                {formatSize(doc.sizeBytes)}
                {doc.pageCount ? ` · ${doc.pageCount} pages` : ""}
                {doc.status === "ready" ? ` · ${doc.chunkCount} chunks` : ""}
                {doc.error ? ` · ${doc.error}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <StatusBadge doc={doc} />
              <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => remove.mutate(doc.id)} aria-label={`Delete ${doc.filename}`}>
                Delete
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
