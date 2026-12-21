import { z } from "zod";
import { CHUNK_MODALITIES } from "./constants.js";

export const CHAT_MESSAGE_MAX = 4000;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

export const ChatRequestSchema = z.object({
  message: z.string().trim().min(1, "Type a question").max(CHAT_MESSAGE_MAX, `At most ${CHAT_MESSAGE_MAX} characters`),
  /** Continue this conversation (must be the caller's). Omit to start a new one. */
  threadId: objectId.optional(),
  /** Search only these documents. */
  documentIds: z.array(objectId).max(50).optional(),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

/** A chunk the answer cites. Marker `[n]` in the answer refers to `sources[n - 1]`. */
export const SourceSchema = z.object({
  chunkId: z.string(),
  documentId: z.string(),
  filename: z.string(),
  modality: z.enum(CHUNK_MODALITIES),
  text: z.string(),
  page: z.number().int().positive().optional(),
  startSec: z.number().nonnegative().optional(),
  endSec: z.number().nonnegative().optional(),
  thumbnailUrl: z.string().optional(),
  mediaUrl: z.string().optional(),
  score: z.number(),
});
export type Source = z.infer<typeof SourceSchema>;

export const ChatResponseSchema = z.object({
  answer: z.string(),
  sources: z.array(SourceSchema),
  threadId: z.string(),
  /** The assistant message in the thread's transcript (for feedback). */
  messageId: z.string(),
});
export type ChatResponse = z.infer<typeof ChatResponseSchema>;

/** Agent steps, in the order they can happen. */
export const CHAT_STEPS = ["search", "grade", "rewrite", "answer", "check", "retry"] as const;
export type ChatStep = (typeof CHAT_STEPS)[number];

/**
 * Events of `POST /chat/stream` (SSE: `event: <type>`, `data: <JSON payload>`).
 * - `token`: the agent's text as it's written. A `search` or `retry` step means that text was not the
 *   final answer: clear the draft.
 * - `done.answer`: the final answer with `[n]` citation markers. Show it in place of the draft.
 */
export const ChatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("step"), data: z.object({ name: z.enum(CHAT_STEPS) }) }),
  z.object({ type: z.literal("token"), data: z.object({ text: z.string() }) }),
  z.object({ type: z.literal("sources"), data: z.object({ sources: z.array(SourceSchema) }) }),
  z.object({ type: z.literal("done"), data: z.object({ threadId: z.string(), messageId: z.string(), answer: z.string() }) }),
  z.object({ type: z.literal("error"), data: z.object({ code: z.string(), message: z.string() }) }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEventSchema>;
