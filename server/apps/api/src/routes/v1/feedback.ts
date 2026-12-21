import { Router } from "express";
import { Feedback } from "@mrag/core";
import { FeedbackRequestSchema, type FeedbackResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { getTranscript } from "../../graph/builder.js";
import { AppError } from "../../http/errors.js";
import { withDb } from "../../http/withDb.js";
import { findOwnedThread } from "../../services/threads.js";

export const feedbackRouter = Router();
feedbackRouter.use(requireAuth, withDb);

/**
 * Thumbs up/down on an answer in one of the user's own conversations. The message must be an
 * assistant message of that thread's transcript (404 otherwise). Rating again replaces the earlier
 * rating and comment.
 */
feedbackRouter.post("/", async (req, res) => {
  const userId = req.auth!.userId;
  const input = FeedbackRequestSchema.parse(req.body);
  const thread = await findOwnedThread(userId, input.threadId);
  const transcript = await getTranscript(thread._id.toString(), thread.checkpointId);
  if (!transcript.some((m) => m.id === input.messageId && m.role === "assistant")) {
    throw new AppError("NOT_FOUND", "Message not found");
  }

  const comment = input.comment || undefined;
  await Feedback.updateOne(
    { userId, messageId: input.messageId },
    {
      $set: { threadId: thread._id, rating: input.rating, ...(comment ? { comment } : {}) },
      ...(comment ? {} : { $unset: { comment: 1 } }),
    },
    { upsert: true },
  );
  const body: FeedbackResponse = { messageId: input.messageId, feedback: { rating: input.rating, ...(comment ? { comment } : {}) } };
  res.json(body);
});
