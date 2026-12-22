import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { get, put } from "@vercel/blob";

/** Everything is private, as in the API (blob URLs never reach the browser). */
const ACCESS = "private" as const;

/** Scratch space for one document. Steps of a run usually land on the same container, so the download is reused. */
export function workDir(documentId: string): string {
  return path.join(process.env.MEDIA_WORK_DIR || path.join(os.tmpdir(), "mrag-media"), documentId);
}

/** Downloads the original to the work dir once (an earlier step's copy is reused). Returns the local path. */
export async function downloadSource(pathname: string, documentId: string): Promise<string> {
  const dir = workDir(documentId);
  const file = path.join(dir, "source");
  try {
    if ((await stat(file)).size > 0) return file;
  } catch {
    // not downloaded yet
  }
  await mkdir(dir, { recursive: true });
  const res = await get(pathname, { access: ACCESS });
  if (!res?.stream) throw new Error(`Original not found: ${pathname}`);
  const part = `${file}.part`;
  await pipeline(Readable.fromWeb(res.stream as unknown as WebReadableStream), createWriteStream(part));
  await rename(part, file);
  return file;
}

/** Above this size, uploads go in parts (Blob's multipart upload): playback copies of long recordings get big. */
const MULTIPART_BYTES = 50 * 1024 * 1024;

export async function uploadFile(localPath: string, pathname: string, contentType: string): Promise<string> {
  const { size } = await stat(localPath);
  await put(pathname, size > MULTIPART_BYTES ? createReadStream(localPath) : await readFile(localPath), {
    access: ACCESS,
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
    multipart: size > MULTIPART_BYTES,
  });
  return pathname;
}

export async function uploadBuffer(body: Buffer, pathname: string, contentType: string): Promise<string> {
  await put(pathname, body, { access: ACCESS, contentType, addRandomSuffix: false, allowOverwrite: true });
  return pathname;
}

export async function cleanWorkDir(documentId: string): Promise<void> {
  await rm(workDir(documentId), { recursive: true, force: true });
}
