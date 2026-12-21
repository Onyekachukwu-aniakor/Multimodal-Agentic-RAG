import { Router } from "express";
import { Thread, toThreadDto } from "@mrag/core";
import type { ThreadDetailResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { getTranscript } from "../../graph/builder.js";
import { deleteThreadCheckpoints } from "../../graph/checkpointer.js";
import { AppError } from "../../http/errors.js";
import { objectIdParam } from "../../http/params.js";
import { withDb } from "../../http/withDb.js";

export const threadsRouter = Router();
threadsRouter.use(requireAuth, withDb);

/** The user's own thread, or 404 (also when it belongs to someone else). */
async function findOwned(userId: string, id: unknown) {
  const thread = await Thread.findOne({ _id: objectIdParam(id), userId });
  if (!thread) throw new AppError("NOT_FOUND", "Conversation not found");
  return thread;
}

threadsRouter.get("/", async (req, res) => {
  const threads = await Thread.find({ userId: req.auth!.userId }).sort({ lastMessageAt: -1 }).limit(100);
  res.json({ threads: threads.map(toThreadDto) });
});

threadsRouter.get("/:id", async (req, res) => {
  const thread = await findOwned(req.auth!.userId, req.params.id);
  const body: ThreadDetailResponse = { thread: toThreadDto(thread), messages: await getTranscript(thread._id.toString(), thread.checkpointId) };
  res.json(body);
});

threadsRouter.delete("/:id", async (req, res) => {
  const thread = await findOwned(req.auth!.userId, req.params.id);
  if (thread.runningUntil && thread.runningUntil > new Date()) {
    throw new AppError("CONFLICT", "A reply in this conversation is still being written. Try again in a moment.");
  }
  await deleteThreadCheckpoints(thread._id.toString());
  await Thread.deleteOne({ _id: thread._id });
  res.status(204).end();
});
