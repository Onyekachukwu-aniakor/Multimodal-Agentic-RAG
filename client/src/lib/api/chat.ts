import { ChatResponseSchema, type ChatRequest, type ChatResponse } from "@mrag/shared";
import { api } from "../http/axios";

/** Answers can take a while (retrieval + Claude), so this call gets a longer timeout than the default. */
const CHAT_TIMEOUT_MS = 120_000;

/** Non-streaming chat (Phase 3). Streaming over fetch arrives in Phase 5. */
export async function sendChat(input: ChatRequest, signal?: AbortSignal): Promise<ChatResponse> {
  return ChatResponseSchema.parse((await api.post("/chat", input, { signal, timeout: CHAT_TIMEOUT_MS })).data);
}
