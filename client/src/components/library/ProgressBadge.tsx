import type { DocumentDto } from "@mrag/shared";

const STATUS: Record<DocumentDto["status"], { label: string; style: string }> = {
  uploaded: { label: "Queued", style: "bg-slate-100 text-slate-600" },
  processing: { label: "Processing", style: "bg-amber-50 text-amber-700" },
  ready: { label: "Ready", style: "bg-emerald-50 text-emerald-700" },
  failed: { label: "Failed", style: "bg-red-50 text-red-700" },
  deleting: { label: "Deleting", style: "bg-slate-100 text-slate-500" },
};

/** Ingestion stages (Document.progress.stage, set in server/apps/api/src/jobs/ingest.ts) in plain words. */
const STAGE: Record<string, string> = {
  parsing: "Reading",
  rendering: "Preparing pages",
  segmenting: "Splitting recording",
  transcribing: "Transcribing",
  embedding: "Indexing",
};

/** Status pill, plus a progress bar while the document is processed. */
export function ProgressBadge({ doc, wide = false }: { doc: DocumentDto; wide?: boolean }) {
  const { stage, done, total } = doc.progress;
  const status = STATUS[doc.status];
  const busy = doc.status === "processing" || doc.status === "uploaded";
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
  const stageLabel = STAGE[stage] ?? (stage ? stage.replace(/[-_]/g, " ") : "");

  return (
    <div className={`flex flex-col gap-1 ${wide ? "w-full" : "w-36"}`}>
      <span className={`self-start rounded-full px-2 py-0.5 text-xs font-medium ${status.style}`}>
        {busy && stageLabel ? `${status.label} · ${stageLabel}` : status.label}
      </span>
      {busy && (
        <div
          role="progressbar"
          aria-label={`Processing ${doc.filename}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          className="h-1.5 overflow-hidden rounded-full bg-slate-100"
        >
          <div
            className={`h-full rounded-full bg-amber-400 transition-all ${percent === null ? "w-1/3 animate-pulse" : ""}`}
            style={percent === null ? undefined : { width: `${Math.max(percent, 4)}%` }}
          />
        </div>
      )}
    </div>
  );
}
