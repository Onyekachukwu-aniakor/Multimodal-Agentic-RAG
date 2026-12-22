import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { Request, Response } from "express";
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

/** One `bytes=start-end` range (open-ended and suffix forms too); anything else is ignored and the whole file is sent. */
const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/;

/**
 * Streams a private blob to an <audio>/<video> element, honouring a single HTTP Range (players seek with
 * them, and Safari requires them). The range is passed on to Blob storage, which answers with the part.
 */
export async function sendBlobRange(
  req: Request,
  res: Response,
  pathname: string,
  opts: { contentType: string; maxAgeSec: number },
): Promise<void> {
  const range = typeof req.headers.range === "string" && SINGLE_RANGE.test(req.headers.range.trim()) && req.headers.range.trim() !== "bytes=-"
    ? req.headers.range.trim()
    : undefined;
  let blob;
  try {
    blob = await openBlob(pathname, range ? { headers: { range } } : {});
  } catch (err) {
    // Blob storage refuses a range past the end with 416.
    if (range && /\b416\b/.test(String(err))) {
      res.status(416).setHeader("Content-Range", "bytes */*").end();
      return;
    }
    throw err;
  }
  if (!blob?.stream) throw new AppError("NOT_FOUND", "File not found");

  const contentRange = blob.headers.get("content-range");
  res.status(range && contentRange ? 206 : 200);
  res.setHeader("Content-Type", opts.contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", `private, max-age=${opts.maxAgeSec}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (range && contentRange) res.setHeader("Content-Range", contentRange);
  const length = blob.headers.get("content-length");
  if (length) res.setHeader("Content-Length", length);

  // pipeline() handles backpressure and stops reading when the player goes away (it often does, mid-file).
  try {
    await pipeline(Readable.fromWeb(blob.stream as unknown as WebReadableStream), res);
  } catch (err) {
    if (!res.destroyed && !(err instanceof Error && "code" in err && err.code === "ERR_STREAM_PREMATURE_CLOSE")) throw err;
  }
}
