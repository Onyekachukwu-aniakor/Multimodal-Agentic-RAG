import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { DOCUMENT_KINDS, DOCUMENT_STATUSES, type DocumentDto } from "@mrag/shared";

const documentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    filename: { type: String, required: true },
    mimeType: { type: String, required: true },
    kind: { type: String, enum: DOCUMENT_KINDS, required: true },
    // Private Vercel Blob location of the original file. Never sent to the browser.
    blobUrl: { type: String, required: true },
    blobPathname: { type: String, required: true, unique: true },
    sizeBytes: { type: Number, required: true },
    durationSec: { type: Number },
    pageCount: { type: Number },
    // Audio/video: private Blob pathname of the browser-friendly copy the players stream (unset: stream the original).
    playbackPathname: { type: String },
    playbackMimeType: { type: String },
    status: { type: String, enum: DOCUMENT_STATUSES, default: "uploaded", required: true },
    progress: {
      stage: { type: String, default: "queued" },
      done: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    chunkCount: { type: Number, default: 0 },
    error: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
documentSchema.index({ userId: 1, createdAt: -1 });

export type DocumentDoc = InferSchemaType<typeof documentSchema> & { _id: mongoose.Types.ObjectId };

// Named DocumentModel: `Document` would shadow the DOM global in shared code.
export const DocumentModel: Model<InferSchemaType<typeof documentSchema>> =
  (mongoose.models.Document as Model<InferSchemaType<typeof documentSchema>>) ??
  mongoose.model("Document", documentSchema);

export function toDocumentDto(d: DocumentDoc): DocumentDto {
  return {
    id: d._id.toString(),
    filename: d.filename,
    mimeType: d.mimeType,
    kind: d.kind,
    sizeBytes: d.sizeBytes,
    pageCount: d.pageCount ?? undefined,
    durationSec: d.durationSec ?? undefined,
    status: d.status,
    progress: { stage: d.progress?.stage ?? "queued", done: d.progress?.done ?? 0, total: d.progress?.total ?? 0 },
    chunkCount: d.chunkCount ?? 0,
    error: d.error ?? undefined,
    createdAt: new Date(d.createdAt).toISOString(),
  };
}
