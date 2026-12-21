import { Router } from "express";
import { Feedback, Thread, toThreadDto } from "@mrag/core";
import type { ThreadDetailResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { getTranscript } from "../../graph/builder.js";
import { deleteThreadCheckpoints } from "../../graph/checkpointer.js";
import { AppError } from "../../http/errors.js";
import { sendBlob } from "../../http/sendBlob.js";
import { withDb } from "../../http/withDb.js";
import { deleteBlobPrefix, threadPrefix } from "../../services/blobStore.js";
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

const IMAGE_ID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

/** An image attached to a question in this thread. */
threadsRouter.get("/:id/images/:imageId", async (req, res) => {
  const userId = req.auth!.userId;
  const thread = await findOwnedThread(userId, req.params.id);
  const imageId = String(req.params.imageId);
  if (!IMAGE_ID.test(imageId)) throw new AppError("NOT_FOUND", "Image not found");
  await sendBlob(res, `${threadPrefix(userId, thread._id.toString())}attachments/${imageId.toLowerCase()}.jpg`, {
    contentType: "image/jpeg",
    maxAgeSec: 3600,
  });
});

threadsRouter.delete("/:id", async (req, res) => {
  const thread = await findOwnedThread(req.auth!.userId, req.params.id);
  if (thread.runningUntil && thread.runningUntil > new Date()) {
    throw new AppError("CONFLICT", "A reply in this conversation is still being written. Try again in a moment.");
  }
  await deleteThreadCheckpoints(thread._id.toString());
  await Feedback.deleteMany({ threadId: thread._id });
  await Thread.deleteOne({ _id: thread._id });
  // Attached images and copies of result images (best effort: the thread is already gone).
  await deleteBlobPrefix(threadPrefix(req.auth!.userId, thread._id.toString())).catch((err: unknown) =>
    console.error("Deleting conversation images failed", err),
  );
  res.status(204).end();
});
