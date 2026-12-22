import { useRef, useState, type DragEvent } from "react";
import { SUPPORTED_UPLOAD_EXTENSIONS } from "@mrag/shared";
import type { UploadItem } from "../../hooks/useDocuments";
import { Button } from "../ui/Button";

/** Drop files or pick them; each upload shows its progress until the document list takes over. */
export function UploadZone({ items, onFiles, onDismiss }: { items: UploadItem[]; onFiles: (files: File[]) => void; onDismiss: (key: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFiles(files);
  }

  return (
    <section aria-label="Upload documents">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center transition ${
          over ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-surface"
        }`}
      >
        <p className="text-sm font-medium text-slate-700">Drop files here to upload</p>
        <p className="text-xs text-slate-500">{SUPPORTED_UPLOAD_EXTENSIONS.join(", ")}</p>
        <Button variant="secondary" size="sm" className="mt-1" onClick={() => input.current?.click()}>
          Choose files
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          aria-label="Choose files to upload"
          accept={SUPPORTED_UPLOAD_EXTENSIONS.join(",")}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) onFiles(files);
            e.target.value = "";
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Uploads">
          {items.map((item) => (
            <li key={item.key} className="rounded-lg border border-slate-200 bg-surface px-3 py-2">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate font-medium">{item.name}</span>
                {item.status === "error" ? (
                  <Button variant="ghost" size="sm" onClick={() => onDismiss(item.key)} aria-label={`Dismiss ${item.name}`}>
                    Dismiss
                  </Button>
                ) : (
                  <span className="shrink-0 text-xs text-slate-500">{item.status === "queued" ? "Waiting…" : `Uploading ${Math.round(item.progress)}%`}</span>
                )}
              </div>
              {item.status === "error" ? (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {item.error}
                </p>
              ) : (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${item.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(item.progress)}
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"
                >
                  <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${Math.max(item.progress, 2)}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
