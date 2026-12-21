import { Router } from "express";
import { Feedback, Thread, toThreadDto } from "@mrag/core";
import type { ThreadDetailResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { getTranscript } from "../../graph/builder.js";
import { deleteThreadCheckpoints } from "../../graph/checkpointer.js";
import { AppError } from "../../http/errors.js";
import { withDb } from "../../http/withDb.js";
import { findOwnedThread, withFeedback } from "../../services/threads.js";

export const threadsRouter = Router();
threadsRouter.use(requireAuth, withDb);

threadsRouter.get("/", async (req, res) => {
  const threads = await Thread.find({ userId: req.auth!.userId }).sort({ lastMessageAt: -1 }).limit(100);
  res.json({ threads: threads.map(toThreadDto) });
});

/** The thread with its transcript; assistant messages carry the user's own rating. */
threadsRouter.get("/:id", async (req, res) => {
  const userId = req.auth!.userId;
  const thread = await findOwnedThread(userId, req.params.id);
  const threadId = thread._id.toString();
  const messages = await withFeedback(userId, threadId, await getTranscript(threadId, thread.checkpointId));
  const body: ThreadDetailResponse = { thread: toThreadDto(thread), messages };
  res.json(body);
});

threadsRouter.delete("/:id", async (req, res) => {
  const thread = await findOwnedThread(req.auth!.userId, req.params.id);
  if (thread.runningUntil && thread.runningUntil > new Date()) {
    throw new AppError("CONFLICT", "A reply in this conversation is still being written. Try again in a moment.");
  }
  await deleteThreadCheckpoints(thread._id.toString());
  await Feedback.deleteMany({ threadId: thread._id });
  await Thread.deleteOne({ _id: thread._id });
  res.status(204).end();
});
