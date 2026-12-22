import { useEffect, useRef, useState } from "react";
import { useDocuments } from "../../hooks/useDocuments";

/** Limits the search to some documents (`documentIds` on the request). Empty means all of them. */
export function ScopePicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const documents = useDocuments();
  const ready = documents.data?.filter((d) => d.status === "ready") ?? [];
  const names = new Map(documents.data?.map((d) => [d.id, d.filename]));

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const label = value.length === 0 ? "All documents" : value.length === 1 ? (names.get(value[0]!) ?? "1 document") : `${value.length} documents`;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-label={`Search in: ${label}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex max-w-64 items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
      >
        <span className="text-slate-400">Search in:</span>
        <span className="truncate font-medium">{label}</span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-10 mb-1 w-72 rounded-xl border border-slate-200 bg-surface p-2 shadow-lg">
          <fieldset>
            <legend className="px-2 py-1 text-xs font-semibold text-slate-500">Only search these documents</legend>
            {ready.length === 0 && <p className="px-2 py-1 text-xs text-slate-400">No ready documents yet.</p>}
            <div className="max-h-56 overflow-y-auto">
              {ready.map((d) => (
                <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={value.includes(d.id)} onChange={() => toggle(d.id)} className="accent-brand-600" />
                  <span className="truncate">{d.filename}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {value.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-xs font-medium text-brand-ink hover:bg-slate-50">
              Search all documents
            </button>
          )}
        </div>
      )}
    </div>
  );
}
