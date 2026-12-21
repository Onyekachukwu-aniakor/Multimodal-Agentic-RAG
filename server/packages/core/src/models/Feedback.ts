import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { FEEDBACK_RATINGS } from "@mrag/shared";

/** Thumbs up/down on one answer. One per user and message: rating again replaces it. */
const feedbackSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    threadId: { type: Schema.Types.ObjectId, ref: "Thread", required: true },
    /** The assistant message's id in the thread's transcript. */
    messageId: { type: String, required: true },
    rating: { type: String, enum: FEEDBACK_RATINGS, required: true },
    comment: { type: String },
  },
  { timestamps: true },
);
feedbackSchema.index({ userId: 1, messageId: 1 }, { unique: true });
feedbackSchema.index({ threadId: 1 });

export const Feedback: Model<InferSchemaType<typeof feedbackSchema>> =
  (mongoose.models.Feedback as Model<InferSchemaType<typeof feedbackSchema>>) ?? mongoose.model("Feedback", feedbackSchema);
