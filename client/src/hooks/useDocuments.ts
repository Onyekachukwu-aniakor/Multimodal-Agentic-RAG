import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { resolveUploadType, SUPPORTED_UPLOAD_EXTENSIONS, type DocumentDto } from "@mrag/shared";
import { deleteDocument, getDocument, getDocumentFile, listDocuments, uploadDocument } from "../lib/api/documents";
import { toClientError } from "../lib/http/errors";

export const documentKeys = {
  list: ["documents", "list"] as const,
  detail: (id: string) => ["documents", "detail", id] as const,
};

export const isProcessing = (doc: Pick<DocumentDto, "status">) => doc.status === "uploaded" || doc.status === "processing";
const POLL_MS = 2_000;

/** The user's documents; polls while any of them is still being processed. */
export function useDocuments() {
  return useQuery({
    queryKey: documentKeys.list,
    queryFn: ({ signal }) => listDocuments(signal),
    refetchInterval: (q) => (q.state.data?.some(isProcessing) ? POLL_MS : false),
  });
}

/** One document; polls while it's being processed. */
export function useDocument(id: string) {
  return useQuery({
    queryKey: documentKeys.detail(id),
    queryFn: ({ signal }) => getDocument(id, signal),
    refetchInterval: (q) => (q.state.data && isProcessing(q.state.data) ? POLL_MS : false),
  });
}

export function useDeleteDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteDocument,
    onSuccess: (_data, id) => {
      // Hidden at once (status "deleting"); the list query no longer returns it.
      qc.setQueryData<DocumentDto[]>(documentKeys.list, (docs) => docs?.filter((d) => d.id !== id));
      qc.removeQueries({ queryKey: documentKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: documentKeys.list });
    },
  });
}

export type UploadItem = {
  key: string;
  name: string;
  status: "queued" | "uploading" | "error";
  /** Upload progress, 0–100. */
  progress: number;
  error?: string;
};

/**
 * Uploads files one at a time: token (Axios) → Vercel Blob (with progress) → register (Axios).
 * A finished upload leaves the queue; the document list then shows its processing progress.
 */
export function useUploadQueue() {
  const qc = useQueryClient();
  const [items, setItems] = useState<UploadItem[]>([]);
  const pending = useRef<{ key: string; file: File }[]>([]);
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const update = (key: string, patch: Partial<UploadItem>) =>
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    while (pending.current.length) {
      const { key, file } = pending.current.shift()!;
      const ac = new AbortController();
      abort.current = ac;
      update(key, { status: "uploading" });
      try {
        await uploadDocument(file, { signal: ac.signal, onProgress: (p) => update(key, { progress: p }) });
        setItems((xs) => xs.filter((x) => x.key !== key));
      } catch (err) {
        if (ac.signal.aborted) break;
        update(key, { status: "error", error: toClientError(err).message });
      }
      void qc.invalidateQueries({ queryKey: documentKeys.list });
    }
    running.current = false;
  }, [qc]);

  const add = useCallback(
    (files: File[]) => {
      const added: UploadItem[] = [];
      for (const file of files) {
        const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
        if (!resolveUploadType(file.name, file.type)) {
          added.push({ key, name: file.name, status: "error", progress: 0, error: `Unsupported file type. Use ${SUPPORTED_UPLOAD_EXTENSIONS.join(", ")}.` });
          continue;
        }
        added.push({ key, name: file.name, status: "queued", progress: 0 });
        pending.current.push({ key, file });
      }
      setItems((xs) => [...xs, ...added]);
      void pump();
    },
    [pump],
  );

  const dismiss = useCallback((key: string) => setItems((xs) => xs.filter((x) => x.key !== key)), []);

  return { items, add, dismiss };
}

/**
 * Opens a document's original file in a new tab (PDFs at a page). The file comes through the
 * authenticated endpoint as a blob. The tab is opened right away, before the download, so popup
 * blockers allow it.
 */
export function useOpenDocument() {
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (documentId: string, page?: number) => {
    const tab = window.open("", "_blank");
    setOpening(documentId);
    setError(null);
    try {
      const url = URL.createObjectURL(await getDocumentFile(documentId));
      const target = page ? `${url}#page=${page}` : url;
      if (tab) tab.location.href = target;
      else window.location.assign(target);
      // The tab has loaded it by then; free the memory.
      setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    } catch (err) {
      tab?.close();
      setError(toClientError(err).message);
    } finally {
      setOpening(null);
    }
  }, []);

  return { open, opening, error };
}
