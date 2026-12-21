import { Types } from "mongoose";
import { Thread } from "@mrag/core";
import { MAX_THREAD_TURNS, type ChatRequest, type ChatResponse, type ChatStreamEvent } from "@mrag/shared";
import { deleteThreadCheckpoints, pruneCheckpoints } from "../graph/checkpointer.js";
import { runAgent } from "../graph/builder.js";
import { AppError } from "../http/errors.js";

/** A run holds its thread for at most this long (longer than a Vercel function can live). */
export const RUN_LEASE_MS = 5 * 60_000;
const TITLE_CHARS = 80;

function threadTitle(question: string): string {
  const flat = question.replace(/\s+/g, " ").trim();
  return flat.length > TITLE_CHARS ? `${flat.slice(0, TITLE_CHARS - 1)}…` : flat;
}

/**
 * Locks the user's thread for one run, or creates a new locked thread.
 * Another user's thread is a 404 (ownership check before any LangGraph state is touched).
 */
async function acquireThread(
  userId: string,
  question: string,
  threadId?: string,
): Promise<{ id: string; created: boolean; checkpointId: string | null }> {
  const now = new Date();
  const lease = new Date(now.getTime() + RUN_LEASE_MS);
  if (!threadId) {
    const t = await Thread.create({ userId, title: threadTitle(question), runningUntil: lease });
    return { id: t._id.toString(), created: true, checkpointId: null };
  }
  const locked = await Thread.findOneAndUpdate(
    {
      _id: new Types.ObjectId(threadId),
      userId,
      turnCount: { $lt: MAX_THREAD_TURNS },
      $or: [{ runningUntil: null }, { runningUntil: { $lt: now } }],
    },
    { $set: { runningUntil: lease } },
  );
  if (locked) return { id: threadId, created: false, checkpointId: locked.checkpointId ?? null };

  const t = await Thread.findOne({ _id: threadId, userId }, { turnCount: 1 }).lean();
  if (!t) throw new AppError("NOT_FOUND", "Conversation not found");
  if ((t.turnCount ?? 0) >= MAX_THREAD_TURNS) {
    throw new AppError("CONFLICT", "This conversation is full. Start a new one to keep asking.");
  }
  throw new AppError("CONFLICT", "A reply in this conversation is still being written. Try again in a moment.");
}

export type ChatRunOptions = {
  signal?: AbortSignal;
  /** Called once the thread is owned and locked, before the agent starts. */
  onStart?: (threadId: string) => void;
  /** Streams `step` / `token` events; `sources` and `done` are left to the caller. */
  onEvent?: (event: ChatStreamEvent) => void;
};

/** One question on a thread: ownership + lock, agent run, thread bookkeeping. Used by /chat and /chat/stream. */
export async function runChat(userId: string, input: ChatRequest, opts: ChatRunOptions = {}): Promise<ChatResponse> {
  const thread = await acquireThread(userId, input.message, input.threadId);
  try {
    opts.onStart?.(thread.id);
    const result = await runAgent({
      threadId: thread.id,
      fromCheckpointId: thread.checkpointId,
      userId,
      question: input.message,
      documentIds: input.documentIds,
      signal: opts.signal,
      onEvent: opts.onEvent,
    });
    await Thread.updateOne(
      { _id: thread.id },
      { $inc: { turnCount: 1 }, $set: { lastMessageAt: new Date(), checkpointId: result.checkpointId }, $unset: { runningUntil: 1 } },
    );
    await pruneCheckpoints(thread.id, result.checkpointId).catch((err: unknown) => console.error("Checkpoint pruning failed", err));
    return { answer: result.answer, sources: result.sources, threadId: thread.id, messageId: result.messageId };
  } catch (err) {
    // runAgent rolled back; Thread.checkpointId still names the last good state. Release the thread, and drop it if it was new.
    if (thread.created) {
      await Thread.deleteOne({ _id: thread.id }).catch(() => undefined);
      await deleteThreadCheckpoints(thread.id).catch(() => undefined);
    }
    else await Thread.updateOne({ _id: thread.id }, { $unset: { runningUntil: 1 } }).catch(() => undefined);
    throw err;
  }
}
