import { Link, useNavigate, useParams } from "react-router";
import { formatTimestamp } from "@mrag/shared";
import { ProgressBadge } from "../components/library/ProgressBadge";
import { AuthedImage } from "../components/media/AuthedImage";
import { MediaPlayer } from "../components/media/MediaPlayer";
import { Button } from "../components/ui/Button";
import { ConfirmButton } from "../components/ui/ConfirmButton";
import { useDeleteDocument, useDocument, useOpenDocument } from "../hooks/useDocuments";
import { getDocumentMediaUrl } from "../lib/api/media";
import { formatBytes, formatDate } from "../lib/format";
import { toClientError } from "../lib/http/errors";

const KIND_LABEL = { text: "Text document", pdf: "PDF", image: "Image", audio: "Audio", video: "Video" } as const;

/** One document: details, processing progress, open the original, ask about it, delete. */
export function DocumentDetailPage() {
  const { documentId = "" } = useParams();
  const doc = useDocument(documentId);
  const file = useOpenDocument();
  const remove = useDeleteDocument();
  const navigate = useNavigate();

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 py-8">
        <Link to="/library" className="text-sm text-slate-500 hover:text-slate-700">
          ← Library
        </Link>

        {doc.isPending ? (
          <p role="status" className="mt-6 text-sm text-slate-400">
            Loading…
          </p>
        ) : doc.isError ? (
          <p className="mt-6 text-sm text-slate-600">
            {toClientError(doc.error).code === "NOT_FOUND" ? "This document doesn't exist any more." : toClientError(doc.error).message}
          </p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="break-words text-xl font-semibold">{doc.data.filename}</h1>
                <p className="text-sm text-slate-500">{KIND_LABEL[doc.data.kind]}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" loading={file.opening === doc.data.id} onClick={() => void file.open(doc.data.id)}>
                  Open file
                </Button>
                {doc.data.status === "ready" && (
                  <Link to={`/chat?doc=${doc.data.id}`} className="rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">
                    Ask about this document
                  </Link>
                )}
              </div>
            </div>

            {file.error && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                Couldn't open the file: {file.error}
              </p>
            )}

            {doc.data.kind === "image" && (
              <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                <AuthedImage path={`/documents/${doc.data.id}/file`} alt={doc.data.filename} className="mx-auto block max-h-96 min-h-40 w-full object-contain" />
              </section>
            )}

            {(doc.data.kind === "audio" || doc.data.kind === "video") && (
              <section className="mt-6 rounded-2xl border border-slate-200 bg-surface p-4">
                <MediaPlayer
                  key={doc.data.id}
                  kind={doc.data.kind}
                  load={(signal) => getDocumentMediaUrl(doc.data.id, signal)}
                  label={doc.data.filename}
                />
              </section>
            )}

            <section className="mt-6 rounded-2xl border border-slate-200 bg-surface p-5">
              <h2 className="text-sm font-semibold">Status</h2>
              <div className="mt-2 max-w-sm">
                <ProgressBadge doc={doc.data} wide />
              </div>
              {doc.data.status === "failed" && doc.data.error && <p className="mt-2 text-sm text-red-600">{doc.data.error}</p>}

              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
                <Detail label="Size" value={formatBytes(doc.data.sizeBytes)} />
                {doc.data.pageCount != null && <Detail label="Pages" value={String(doc.data.pageCount)} />}
                {doc.data.durationSec != null && <Detail label="Length" value={formatTimestamp(doc.data.durationSec)} />}
                {doc.data.kind !== "image" && (
                  <Detail
                    label={doc.data.kind === "audio" || doc.data.kind === "video" ? "Segments indexed" : "Passages indexed"}
                    value={doc.data.status === "ready" ? String(doc.data.chunkCount) : "—"}
                  />
                )}
                <Detail label="Uploaded" value={formatDate(doc.data.createdAt)} />
              </dl>
            </section>

            <section className="mt-6 flex items-center justify-between rounded-2xl border border-red-100 bg-surface p-5">
              <div>
                <h2 className="text-sm font-semibold">Delete document</h2>
                <p className="text-xs text-slate-500">Removes the file and its passages. Past answers keep their text.</p>
              </div>
              <ConfirmButton
                label="Delete"
                confirmLabel="Delete for good"
                ariaLabel={`Delete ${doc.data.filename}`}
                loading={remove.isPending}
                onConfirm={() => remove.mutate(doc.data.id, { onSuccess: () => void navigate("/library") })}
              />
            </section>
            {remove.isError && (
              <p role="alert" className="mt-2 text-sm text-red-600">
                Couldn't delete: {toClientError(remove.error).message}
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-800">{value}</dd>
    </div>
  );
}
