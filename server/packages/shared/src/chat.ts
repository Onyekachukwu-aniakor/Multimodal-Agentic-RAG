import { z } from "zod";
import { CHUNK_MODALITIES } from "./constants.js";

export const CHAT_MESSAGE_MAX = 4000;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

/** Images attached to one chat message. */
export const MAX_CHAT_IMAGES = 3;
/** Largest attached image, decoded. The client downsizes first; 3 of these stay under Vercel's 4.5 MB body limit. */
export const CHAT_IMAGE_MAX_BYTES = 1_000_000;
export const CHAT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** An image attached to a question, sent inline as base64 (no data: prefix). */
export const ChatImageSchema = z.object({
  mediaType: z.enum(CHAT_IMAGE_TYPES),
  data: z
    .string()
    .max(Math.ceil(CHAT_IMAGE_MAX_BYTES / 3) * 4, "Image is too large")
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid image data"),
});
export type ChatImage = z.infer<typeof ChatImageSchema>;

export const ChatRequestSchema = z.object({
  message: z.string().trim().min(1, "Type a question").max(CHAT_MESSAGE_MAX, `At most ${CHAT_MESSAGE_MAX} characters`),
  /** Continue this conversation (must be the caller's). Omit to start a new one. */
  threadId: objectId.optional(),
  /** Search only these documents. */
  documentIds: z.array(objectId).max(50).optional(),
  /** Images the question is about; the agent can look at them and search with them. */
  images: z.array(ChatImageSchema).max(MAX_CHAT_IMAGES, `At most ${MAX_CHAT_IMAGES} images`).optional(),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

/**
 * A chunk the answer cites. Marker `[n]` in the answer refers to `sources[n - 1]`.
 * `thumbnailUrl` / `mediaUrl` are API paths (relative to /api/v1, fetched with auth), never blob URLs.
 */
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
