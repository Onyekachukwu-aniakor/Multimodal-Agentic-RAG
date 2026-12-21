import { z } from "zod";
import { SourceSchema } from "./chat.js";
import { FeedbackSchema } from "./feedback.js";

/** Questions per conversation; after that, start a new one. */
export const MAX_THREAD_TURNS = 25;
/** Images attached across one conversation. */
export const MAX_THREAD_IMAGES = 12;

export const ThreadSchema = z.object({
  id: z.string(),
  title: z.string(),
  turnCount: z.number().int().nonnegative(),
  lastMessageAt: z.string(),
  createdAt: z.string(),
});
export type ThreadDto = z.infer<typeof ThreadSchema>;

/** One entry of a thread's transcript, as shown to the user. */
export const TranscriptMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  sources: z.array(SourceSchema).optional(),
  /** Images attached to a user message; fetch them from /threads/:threadId/images/:id. */
  images: z.array(z.object({ id: z.string() })).optional(),
  /** The user's own rating of an assistant message (GET /threads/:id only). */
  feedback: FeedbackSchema.optional(),
  createdAt: z.string(),
});
export type TranscriptMessage = z.infer<typeof TranscriptMessageSchema>;

export const ThreadListResponseSchema = z.object({ threads: z.array(ThreadSchema) });
export const ThreadDetailResponseSchema = z.object({ thread: ThreadSchema, messages: z.array(TranscriptMessageSchema) });
export type ThreadDetailResponse = z.infer<typeof ThreadDetailResponseSchema>;
