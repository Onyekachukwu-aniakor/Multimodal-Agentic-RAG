import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * One counter per rate-limit key (e.g. `login:ip:<ip>`) and window. Stored in MongoDB so every
 * Vercel instance shares it; MongoDB deletes a row once its window has ended.
 */
const rateLimitSchema = new Schema(
  {
    _id: { type: String, required: true },
    hits: { type: Number, required: true },
    resetAt: { type: Date, required: true },
  },
  { versionKey: false },
);
rateLimitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit: Model<InferSchemaType<typeof rateLimitSchema>> =
  (mongoose.models.RateLimit as Model<InferSchemaType<typeof rateLimitSchema>>) ??
  mongoose.model("RateLimit", rateLimitSchema);
