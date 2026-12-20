import { Router } from "express";
import { ChatRequestSchema, type ChatResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { withDb } from "../../http/withDb.js";
import { answerQuestion } from "../../services/chatService.js";

export const chatRouter = Router();
chatRouter.use(requireAuth, withDb);

/** Non-streaming chat: retrieve from the user's documents, answer with citations. */
chatRouter.post("/", async (req, res) => {
  const input = ChatRequestSchema.parse(req.body);
  const body: ChatResponse = await answerQuestion(req.auth!.userId, input);
  res.json(body);
});
