import { z } from "zod";

export const FEEDBACK_RATINGS = ["up", "down"] as const;
export const FeedbackRatingSchema = z.enum(FEEDBACK_RATINGS);
export type FeedbackRating = z.infer<typeof FeedbackRatingSchema>;
export const FEEDBACK_COMMENT_MAX = 1000;

/**
 * Thumbs up/down on one answer: `messageId` is the assistant message's id in the thread's
 * transcript. Sending again replaces the earlier rating (and comment).
 */
export const FeedbackRequestSchema = z.object({
  threadId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid id"),
  messageId: z.string().min(1).max(100),
  rating: FeedbackRatingSchema,
  comment: z.string().trim().max(FEEDBACK_COMMENT_MAX, `At most ${FEEDBACK_COMMENT_MAX} characters`).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequestSchema>;

/** The user's feedback on an answer, as returned by the API and attached to transcript messages. */
export const FeedbackSchema = z.object({
  rating: FeedbackRatingSchema,
  comment: z.string().optional(),
});
export type FeedbackDto = z.infer<typeof FeedbackSchema>;

export const FeedbackResponseSchema = z.object({ messageId: z.string(), feedback: FeedbackSchema });
export type FeedbackResponse = z.infer<typeof FeedbackResponseSchema>;
