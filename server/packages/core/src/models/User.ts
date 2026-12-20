import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { USER_ROLES, type PublicUser } from "@mrag/shared";

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: USER_ROLES, default: "user", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: mongoose.Types.ObjectId };

export const User: Model<InferSchemaType<typeof userSchema>> =
  (mongoose.models.User as Model<InferSchemaType<typeof userSchema>>) ?? mongoose.model("User", userSchema);

export function toPublicUser(u: Pick<UserDoc, "_id" | "email" | "name" | "role" | "createdAt">): PublicUser {
  return {
    id: u._id.toString(),
    email: u.email,
    name: u.name,
    role: u.role,
    createdAt: new Date(u.createdAt).toISOString(),
  };
}
