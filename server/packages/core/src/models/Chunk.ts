import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { CHUNK_MODALITIES } from "@mrag/shared";

/**
 * One searchable unit. `text` is always set (the text itself, a caption or a transcript).
 * `embedding` is missing until the ingest job embeds the chunk; the vector index skips such rows.
 * Vector and full-text indexes are created by apps/api/scripts/create-indexes.ts.
 */
const chunkSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    documentId: { type: Schema.Types.ObjectId, ref: "Document", required: true },
    modality: { type: String, enum: CHUNK_MODALITIES, required: true },
    /** Order within the document. */
    index: { type: Number, required: true },
    // Empty only briefly: pages without extractable text get a caption before embedding.
    text: { type: String, default: "" },
    /**
     * Private Blob pathname of derived media: the single-page PDF of a page, the normalised image of an image,
     * the small re-encoded clip of an audio/video segment (what was transcribed and embedded).
     */
    mediaUrl: { type: String },
    /** Private Blob pathname of the JPEG Claude sees: the normalised image, the rendered PDF page, or a video segment's keyframe strip. */
    imageUrl: { type: String },
    /** Private Blob pathname of a small WebP preview (images, rendered PDF pages, video segments). */
    thumbnailUrl: { type: String },
    keyframeUrls: { type: [String], default: undefined },
    page: { type: Number },
    /** Audio/video segments: where the segment sits in the recording. */
    startSec: { type: Number },
    endSec: { type: Number },
    metadata: { type: Schema.Types.Mixed, default: {} },
    embedding: { type: [Number], default: undefined },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
chunkSchema.index({ userId: 1, documentId: 1 });
chunkSchema.index({ userId: 1, createdAt: -1 });
chunkSchema.index({ documentId: 1, index: 1 });

export type ChunkDoc = InferSchemaType<typeof chunkSchema> & { _id: mongoose.Types.ObjectId };

export const Chunk: Model<InferSchemaType<typeof chunkSchema>> =
  (mongoose.models.Chunk as Model<InferSchemaType<typeof chunkSchema>>) ?? mongoose.model("Chunk", chunkSchema);
