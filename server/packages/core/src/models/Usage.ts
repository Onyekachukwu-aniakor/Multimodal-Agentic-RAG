import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** What one user (or `_all`, the whole app) used on one UTC day: the basis of the daily cost limits. */
const usageSchema = new Schema(
  {
    /** A user id, or `_all` for the app-wide total. */
    subject: { type: String, required: true },
    /** UTC day, `YYYY-MM-DD`. */
    day: { type: String, required: true },
    /** Chat questions started. */
    chats: { type: Number, default: 0 },
    /** Claude tokens (input includes cache reads and writes). */
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    /** Files registered for ingestion, and their size. */
    uploads: { type: Number, default: 0 },
    uploadBytes: { type: Number, default: 0 },
    /** Kept for a while for reference, then deleted by MongoDB. */
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
usageSchema.index({ subject: 1, day: 1 }, { unique: true });
usageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type UsageDoc = InferSchemaType<typeof usageSchema>;

export const Usage: Model<UsageDoc> = (mongoose.models.Usage as Model<UsageDoc>) ?? mongoose.model("Usage", usageSchema);
