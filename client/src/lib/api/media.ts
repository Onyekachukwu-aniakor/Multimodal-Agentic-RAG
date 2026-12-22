import { MediaUrlResponseSchema, type MediaUrlResponse } from "@mrag/shared";
import { api } from "../http/axios";

/** API paths that serve the signed-in user's images and files. Anything else is refused (the token must not leave the API). */
const MEDIA_PATH = /^\/(media|threads|documents)\/[\w./-]+$/;

/** Authenticated media: `/media/<chunkId>[/thumbnail]`, `/threads/<id>/images/<imageId>`, `/documents/<id>/file`. */
export async function getMediaBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  if (!MEDIA_PATH.test(path) || path.includes("..")) throw new Error(`Not a media path: ${path}`);
  return (await api.get<Blob>(path, { responseType: "blob", signal, timeout: 60_000 })).data;
}

/** A 5-minute player URL for a cited audio/video segment (with its start and end). */
export async function getSegmentMediaUrl(chunkId: string, signal?: AbortSignal): Promise<MediaUrlResponse> {
  return MediaUrlResponseSchema.parse((await api.post(`/media/${chunkId}/url`, undefined, { signal })).data);
}

/** A 5-minute player URL for a whole audio/video document. */
export async function getDocumentMediaUrl(documentId: string, signal?: AbortSignal): Promise<MediaUrlResponse> {
  return MediaUrlResponseSchema.parse((await api.post(`/documents/${documentId}/url`, undefined, { signal })).data);
}
