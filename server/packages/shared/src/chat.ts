import { z } from "zod";
import { CHUNK_MODALITIES } from "./constants.js";

export const CHAT_MESSAGE_MAX = 4000;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

export const ChatRequestSchema = z.object({
  message: z.string().trim().min(1, "Type a question").max(CHAT_MESSAGE_MAX, `At most ${CHAT_MESSAGE_MAX} characters`),
  /** Phase 3 is stateless: the id is echoed back. Stored threads arrive in Phase 5. */
  threadId: z.string().min(1).max(100).optional(),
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
});
export type ChatResponse = z.infer<typeof ChatResponseSchema>;
