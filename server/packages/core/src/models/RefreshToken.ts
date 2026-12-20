import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * One row per issued refresh token. Only a hash of the token is stored.
 * Rotation: each use revokes the row and issues a new one in the same `family`;
 * presenting a revoked token again revokes the whole family (reuse detection).
 */
const refreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    replacedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
// MongoDB deletes rows once expiresAt has passed.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RefreshTokenDoc = InferSchemaType<typeof refreshTokenSchema> & { _id: mongoose.Types.ObjectId };

export const RefreshToken: Model<InferSchemaType<typeof refreshTokenSchema>> =
  (mongoose.models.RefreshToken as Model<InferSchemaType<typeof refreshTokenSchema>>) ??
  mongoose.model("RefreshToken", refreshTokenSchema);
