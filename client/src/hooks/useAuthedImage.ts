import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getMediaBlob } from "../lib/api/media";

export const mediaKeys = { item: (path: string) => ["media", path] as const };

// Object URLs are freed when TanStack Query drops the cached entry (once per client).
const watched = new WeakSet<QueryClient>();
function revokeOnRemove(qc: QueryClient) {
  if (watched.has(qc)) return;
  watched.add(qc);
  qc.getQueryCache().subscribe((event) => {
    if (event.type !== "removed" || event.query.queryKey[0] !== "media") return;
    const url = event.query.state.data;
    if (typeof url === "string") URL.revokeObjectURL(url);
  });
}

/**
 * An image the browser can't load with a plain <img src> (it needs the access token): fetched with
 * Axios as a blob and shown through an object URL. Cached per path while in use.
 */
export function useAuthedImage(path: string | undefined) {
  const qc = useQueryClient();
  revokeOnRemove(qc);
  const q = useQuery({
    queryKey: mediaKeys.item(path ?? ""),
    queryFn: async ({ signal }) => URL.createObjectURL(await getMediaBlob(path!, signal)),
    enabled: Boolean(path),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
  return { src: q.data, loading: Boolean(path) && q.isPending, error: q.isError };
}
