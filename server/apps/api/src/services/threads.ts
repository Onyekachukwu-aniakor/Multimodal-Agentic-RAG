import { Feedback, Thread } from "@mrag/core";
import type { TranscriptMessage } from "@mrag/shared";
import { AppError } from "../http/errors.js";
import { objectIdParam } from "../http/params.js";

/** The user's own thread, or 404 (also when it belongs to someone else). */
export async function findOwnedThread(userId: string, id: unknown) {
  const thread = await Thread.findOne({ _id: objectIdParam(id, "Conversation"), userId });
  if (!thread) throw new AppError("NOT_FOUND", "Conversation not found");
  return thread;
}

/** Adds the user's own ratings to the assistant messages of a transcript. */
export async function withFeedback(userId: string, threadId: string, messages: TranscriptMessage[]): Promise<TranscriptMessage[]> {
  const rows = await Feedback.find({ userId, threadId }, { messageId: 1, rating: 1, comment: 1 }).lean();
  if (!rows.length) return messages;
  const byMessage = new Map(rows.map((r) => [r.messageId, { rating: r.rating, ...(r.comment ? { comment: r.comment } : {}) }]));
  return messages.map((m) => {
    const feedback = m.role === "assistant" ? byMessage.get(m.id) : undefined;
    return feedback ? { ...m, feedback } : m;
  });
}
