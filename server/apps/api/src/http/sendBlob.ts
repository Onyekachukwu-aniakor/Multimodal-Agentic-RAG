import type { Response } from "express";
import { openBlob } from "../services/blobStore.js";
import { AppError } from "./errors.js";

/**
 * Streams a private blob to the browser after the caller has checked ownership.
 * Blob URLs never leave the server; responses are private and not cached by shared caches.
 */
export async function sendBlob(
  res: Response,
  pathname: string,
  opts: { contentType: string; filename?: string; sizeBytes?: number; maxAgeSec?: number },
): Promise<void> {
  const blob = await openBlob(pathname);
  if (!blob?.stream) throw new AppError("NOT_FOUND", "File not found");
  res.setHeader("Content-Type", opts.contentType);
  if (opts.filename) res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(opts.filename)}`);
  // Derived media never changes at its path, so the browser may keep it briefly; originals are not cached.
  res.setHeader("Cache-Control", opts.maxAgeSec ? `private, max-age=${opts.maxAgeSec}` : "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const size = opts.sizeBytes ?? blob.blob?.size;
  if (size) res.setHeader("Content-Length", String(size));
  const reader = blob.stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(value);
  }
  res.end();
}
