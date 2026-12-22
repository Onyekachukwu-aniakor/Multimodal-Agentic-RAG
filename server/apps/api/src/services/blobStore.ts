import { copy, del, get, list, put } from "@vercel/blob";

/** All files are private: the browser only ever sees them through authenticated API routes. */
const ACCESS = "private" as const;

/** Where a user's uploads go. Upload tokens are only issued for paths under this prefix. */
export const uploadPrefix = (userId: string) => `users/${userId}/uploads/`;
/** Where files derived from a document (e.g. single-page PDFs) go. */
export const derivedPrefix = (userId: string, documentId: string) => `users/${userId}/docs/${documentId}/`;
/**
 * Where a conversation's images go: images attached to questions, and copies of the result images
 * shown to the agent (so its history stays readable after a document is deleted).
 */
export const threadPrefix = (userId: string, threadId: string) => `users/${userId}/threads/${threadId}/`;

export async function readBlob(pathnameOrUrl: string): Promise<Buffer> {
  const res = await get(pathnameOrUrl, { access: ACCESS });
  if (!res?.stream) throw new Error(`Blob not found: ${pathnameOrUrl}`);
  return Buffer.from(await new Response(res.stream).arrayBuffer());
}

/** Opens a blob as a stream (for proxying downloads). Null if it doesn't exist. */
export async function openBlob(pathnameOrUrl: string, opts: { headers?: Record<string, string> } = {}) {
  return get(pathnameOrUrl, { access: ACCESS, ...opts });
}

/** Copies a blob inside the store (no download). */
export async function copyBlob(fromPathnameOrUrl: string, toPathname: string, contentType: string) {
  return copy(fromPathnameOrUrl, toPathname, { access: ACCESS, contentType, addRandomSuffix: false, allowOverwrite: true });
}

export async function writeBlob(pathname: string, body: Buffer, contentType: string) {
  return put(pathname, body, { access: ACCESS, contentType, addRandomSuffix: false, allowOverwrite: true });
}

/** Deletes every blob under a prefix. Returns how many were deleted. */
export async function deleteBlobPrefix(prefix: string): Promise<number> {
  let cursor: string | undefined;
  let count = 0;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    if (page.blobs.length) {
      await del(page.blobs.map((b) => b.url));
      count += page.blobs.length;
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return count;
}

export async function deleteBlobs(pathnamesOrUrls: string[]): Promise<void> {
  if (pathnamesOrUrls.length) await del(pathnamesOrUrls);
}
