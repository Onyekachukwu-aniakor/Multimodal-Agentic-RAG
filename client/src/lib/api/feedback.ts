import { FeedbackResponseSchema, type FeedbackRequest, type FeedbackResponse } from "@mrag/shared";
import { api } from "../http/axios";

/** Thumbs up/down (with an optional comment) on one answer. Rating again replaces it. */
export async function sendFeedback(input: FeedbackRequest): Promise<FeedbackResponse> {
  return FeedbackResponseSchema.parse((await api.post("/feedback", input)).data);
}
