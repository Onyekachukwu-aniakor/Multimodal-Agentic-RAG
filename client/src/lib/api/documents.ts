import { put } from "@vercel/blob/client";
import {
  DocumentListResponseSchema,
  DocumentResponseSchema,
  UploadTokenResponseSchema,
  type DocumentDto,
} from "@mrag/shared";
import { api } from "../http/axios";

export async function listDocuments(signal?: AbortSignal): Promise<DocumentDto[]> {
  return DocumentListResponseSchema.parse((await api.get("/documents", { signal })).data).documents;
}

export async function getDocument(id: string, signal?: AbortSignal): Promise<DocumentDto> {
  return DocumentResponseSchema.parse((await api.get(`/documents/${id}`, { signal })).data).document;
}

/** The original file, through the authenticated endpoint (blob URLs never reach the browser). */
export async function getDocumentFile(id: string, signal?: AbortSignal): Promise<Blob> {
  return (await api.get<Blob>(`/documents/${id}/file`, { responseType: "blob", signal, timeout: 120_000 })).data;
}

export async function deleteDocument(id: string): Promise<void> {
  await api.delete(`/documents/${id}`);
}

/**
 * 1. Ask the API for a one-time upload token (Axios, authenticated).
 * 2. Upload the file straight to private Vercel Blob storage (bypasses the API's body limit).
 * 3. Register it with the API, which starts ingestion.
 */
export async function uploadDocument(
  file: File,
  opts: { onProgress?: (percent: number) => void; signal?: AbortSignal } = {},
): Promise<DocumentDto> {
  const token = UploadTokenResponseSchema.parse(
    (await api.post("/uploads/token", { filename: file.name, contentType: file.type, sizeBytes: file.size }, { signal: opts.signal })).data,
  );
  await put(token.pathname, file, {
    access: token.access,
    token: token.clientToken,
    contentType: token.contentType,
    multipart: file.size > 20 * 1024 * 1024,
    abortSignal: opts.signal,
    onUploadProgress: ({ percentage }) => opts.onProgress?.(percentage),
  });
  return DocumentResponseSchema.parse(
    (await api.post("/documents", { pathname: token.pathname, filename: file.name }, { signal: opts.signal })).data,
  ).document;
}
