import { useState } from "react";
import type { DocumentDto } from "@mrag/shared";
import { DocumentList } from "../components/library/DocumentList";
import { UploadZone } from "../components/library/UploadZone";
import { useDeleteDocument, useDocuments, useUploadQueue } from "../hooks/useDocuments";
import { toClientError } from "../lib/http/errors";

type KindFilter = "all" | DocumentDto["kind"];
const FILTERS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "text", label: "Text" },
  { value: "pdf", label: "PDF" },
];

/** Upload documents, watch them being processed, find and delete them. */
export function LibraryPage() {
  const documents = useDocuments();
  const uploads = useUploadQueue();
  const remove = useDeleteDocument();
  const [kind, setKind] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");

  const all = documents.data ?? [];
  const q = query.trim().toLowerCase();
  const shown = all.filter((d) => (kind === "all" || d.kind === kind) && (!q || d.filename.toLowerCase().includes(q)));

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <div>
          <h1 className="text-xl font-semibold">Library</h1>
          <p className="text-sm text-slate-500">The documents your answers come from. Each one is read and indexed after upload.</p>
        </div>

        <UploadZone items={uploads.items} onFiles={uploads.add} onDismiss={uploads.dismiss} />

        <section aria-label="Your documents" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1" role="group" aria-label="Filter by type">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={kind === f.value}
                  onClick={() => setKind(f.value)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${kind === f.value ? "bg-brand-600 text-white" : "bg-surface text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="doc-search">
              Search documents
            </label>
            <input
              id="doc-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name…"
              className="w-56 rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm outline-none focus:border-brand-500"
            />
          </div>

          {remove.isError && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              Couldn't delete: {toClientError(remove.error).message}
            </p>
          )}

          {documents.isPending ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : documents.isError ? (
            <p role="alert" className="text-sm text-red-600">
              Couldn't load your documents: {toClientError(documents.error).message}
            </p>
          ) : all.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-surface px-4 py-8 text-center text-sm text-slate-500">No documents yet. Upload one to get started.</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-slate-500">No documents match.</p>
          ) : (
            <DocumentList documents={shown} onDelete={(d) => remove.mutate(d.id)} deletingId={remove.isPending ? (remove.variables ?? null) : null} />
          )}
        </section>
      </div>
    </main>
  );
}
