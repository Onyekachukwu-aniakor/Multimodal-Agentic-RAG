import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteThread, getThread, listThreads } from "../lib/api/threads";

export const threadKeys = {
  list: ["threads", "list"] as const,
  detail: (id: string) => ["threads", "detail", id] as const,
};

/** The user's conversations, most recent first. */
export function useThreads() {
  return useQuery({ queryKey: threadKeys.list, queryFn: ({ signal }) => listThreads(signal) });
}

/** A conversation with its transcript. */
export function useThread(id: string) {
  return useQuery({ queryKey: threadKeys.detail(id), queryFn: ({ signal }) => getThread(id, signal) });
}

export function useDeleteThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteThread,
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: threadKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: threadKeys.list });
    },
  });
}
