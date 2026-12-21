import { api } from "../http/axios";

/** API paths that serve the signed-in user's images and files. Anything else is refused (the token must not leave the API). */
const MEDIA_PATH = /^\/(media|threads|documents)\/[\w./-]+$/;

/** Authenticated media: `/media/<chunkId>[/thumbnail]`, `/threads/<id>/images/<imageId>`, `/documents/<id>/file`. */
export async function getMediaBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  if (!MEDIA_PATH.test(path) || path.includes("..")) throw new Error(`Not a media path: ${path}`);
  return (await api.get<Blob>(path, { responseType: "blob", signal, timeout: 60_000 })).data;
}
