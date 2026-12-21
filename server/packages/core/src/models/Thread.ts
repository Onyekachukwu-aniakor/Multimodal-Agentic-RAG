import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import type { ThreadDto } from "@mrag/shared";

/**
 * One conversation. Its `_id` is the LangGraph thread_id; the conversation itself (agent history
 * and display transcript) lives in the LangGraph checkpoint.
 */
const threadSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    turnCount: { type: Number, default: 0 },
    /** Images attached to questions so far (limited per thread). */
    imageCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: () => new Date() },
    /**
     * The checkpoint of the last successful run. Runs start from it and reads use it, so a checkpoint
     * a failed or aborted run saved late is never used (and is pruned).
     */
    checkpointId: { type: String },
    /** Run lock: a run holds the thread until this time (a lease, in case a run dies). */
    runningUntil: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
threadSchema.index({ userId: 1, lastMessageAt: -1 });

export type ThreadDoc = InferSchemaType<typeof threadSchema> & { _id: mongoose.Types.ObjectId };

export const Thread: Model<InferSchemaType<typeof threadSchema>> =
  (mongoose.models.Thread as Model<InferSchemaType<typeof threadSchema>>) ?? mongoose.model("Thread", threadSchema);

export function toThreadDto(t: ThreadDoc): ThreadDto {
  return {
    id: t._id.toString(),
    title: t.title,
    turnCount: t.turnCount ?? 0,
    lastMessageAt: new Date(t.lastMessageAt ?? t.createdAt).toISOString(),
    createdAt: new Date(t.createdAt).toISOString(),
  };
}
