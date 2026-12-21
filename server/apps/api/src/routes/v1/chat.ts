import { randomUUID } from "node:crypto";
import { Router } from "express";
import { ChatRequestSchema, type ChatResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { runAgent } from "../../graph/builder.js";
import { withDb } from "../../http/withDb.js";

export const chatRouter = Router();
chatRouter.use(requireAuth, withDb);

/** Non-streaming chat: the agent searches the user's documents and answers with citations. */
chatRouter.post("/", async (req, res) => {
  const input = ChatRequestSchema.parse(req.body);
  const { answer, sources } = await runAgent({
    userId: req.auth!.userId,
    question: input.message,
    documentIds: input.documentIds,
  });
  // Stateless until Phase 5: the thread id is echoed or new.
  const body: ChatResponse = { answer, sources, threadId: input.threadId ?? randomUUID() };
  res.json(body);
});
