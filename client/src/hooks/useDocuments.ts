import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { deleteDocument, listDocuments, uploadDocument } from "../lib/api/documents";

const KEY = ["documents"] as const;
const isBusy = (status: string) => status === "uploaded" || status === "processing";

/** The user's documents; polls every 2 s while any of them is still being processed. */
export function useDocuments() {
  return useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => listDocuments(signal),
    refetchInterval: (q) => (q.state.data?.some((d) => isBusy(d.status)) ? 2_000 : false),
  });
}

export function useUpload() {
  const qc = useQueryClient();
  const [progress, setProgress] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (file: File) => uploadDocument(file, { onProgress: setProgress }),
    onSettled: () => {
      setProgress(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  return { ...mutation, progress };
}

export function useDeleteDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteDocument,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
