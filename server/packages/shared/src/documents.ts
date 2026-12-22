import { z } from "zod";
import { DOCUMENT_KINDS, type DocumentKind } from "./constants.js";

export const DOCUMENT_STATUSES = ["uploaded", "processing", "ready", "failed", "deleting"] as const;
export const DocumentStatus = z.enum(DOCUMENT_STATUSES);
export type DocumentStatus = z.infer<typeof DocumentStatus>;
export const DocumentKindSchema = z.enum(DOCUMENT_KINDS);

export const DocumentProgressSchema = z.object({
  stage: z.string(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type DocumentProgress = z.infer<typeof DocumentProgressSchema>;

/** What the API returns for a document. Never includes the blob URL. */
export const DocumentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  kind: DocumentKindSchema,
  sizeBytes: z.number().int().nonnegative(),
  pageCount: z.number().int().positive().optional(),
  durationSec: z.number().nonnegative().optional(),
  status: DocumentStatus,
  progress: DocumentProgressSchema,
  chunkCount: z.number().int().nonnegative(),
  error: z.string().optional(),
  createdAt: z.string(),
});
export type DocumentDto = z.infer<typeof DocumentSchema>;

export const DocumentResponseSchema = z.object({ document: DocumentSchema });
export const DocumentListResponseSchema = z.object({ documents: z.array(DocumentSchema) });
export type DocumentListResponse = z.infer<typeof DocumentListResponseSchema>;

export const DocumentListQuerySchema = z.object({
  kind: DocumentKindSchema.optional(),
  status: DocumentStatus.optional(),
});

/** Accepted file types: text, PDF, images (Phase 7), audio and video (Phase 8). */
const UPLOAD_TYPES: Record<string, { kind: DocumentKind; ext: string[] }> = {
  "text/plain": { kind: "text", ext: [".txt"] },
  "text/markdown": { kind: "text", ext: [".md", ".markdown"] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { kind: "text", ext: [".docx"] },
  "application/pdf": { kind: "pdf", ext: [".pdf"] },
  "image/png": { kind: "image", ext: [".png"] },
  "image/jpeg": { kind: "image", ext: [".jpg", ".jpeg"] },
  "image/webp": { kind: "image", ext: [".webp"] },
  "audio/mpeg": { kind: "audio", ext: [".mp3"] },
  "audio/wav": { kind: "audio", ext: [".wav"] },
  "audio/mp4": { kind: "audio", ext: [".m4a"] },
  "video/mp4": { kind: "video", ext: [".mp4"] },
  "video/quicktime": { kind: "video", ext: [".mov"] },
};
/** Other names browsers report for the same types. */
const MIME_ALIASES: Record<string, string> = {
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
};
export const isMediaKind = (kind: DocumentKind): kind is "audio" | "video" => kind === "audio" || kind === "video";
export const SUPPORTED_UPLOAD_MIME_TYPES = Object.keys(UPLOAD_TYPES);
export const SUPPORTED_UPLOAD_EXTENSIONS = Object.values(UPLOAD_TYPES).flatMap((t) => t.ext);

/**
 * Resolves the canonical MIME type and kind for an upload. Uses the extension when the
 * browser reports no type or a generic one (e.g. .md files often arrive as "").
 */
export function resolveUploadType(filename: string, mimeType?: string): { mimeType: string; kind: DocumentKind } | null {
  const reported = (mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  const mime = MIME_ALIASES[reported] ?? reported;
  if (UPLOAD_TYPES[mime]) return { mimeType: mime, kind: UPLOAD_TYPES[mime]!.kind };
  const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (!ext) return null;
  for (const [m, t] of Object.entries(UPLOAD_TYPES)) {
    if (t.ext.includes(ext)) return { mimeType: m, kind: t.kind };
  }
  return null;
}

const filename = z.string().trim().min(1).max(255);

export const UploadTokenRequestSchema = z.object({
  filename,
  contentType: z.string().max(200).optional(),
  sizeBytes: z.number().int().positive(),
});
export type UploadTokenRequest = z.infer<typeof UploadTokenRequestSchema>;

export const UploadTokenResponseSchema = z.object({
  clientToken: z.string(),
  pathname: z.string(),
  contentType: z.string(),
  access: z.literal("private"),
});
export type UploadTokenResponse = z.infer<typeof UploadTokenResponseSchema>;

export const CreateDocumentRequestSchema = z.object({
  pathname: z.string().min(1).max(500),
  filename,
});
export type CreateDocumentRequest = z.infer<typeof CreateDocumentRequestSchema>;
