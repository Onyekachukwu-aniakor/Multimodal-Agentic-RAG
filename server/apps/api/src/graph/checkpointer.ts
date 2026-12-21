import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";
import { connectDb } from "@mrag/core";

const CHECKPOINTS = "checkpoints";
const CHECKPOINT_WRITES = "checkpoint_writes";

let saver: MongoDBSaver | undefined;
let saverClient: unknown;

/** LangGraph checkpointer on Mongoose's own MongoClient (one connection pool, cached per instance). */
export async function getCheckpointer(): Promise<MongoDBSaver> {
  const conn = await connectDb();
  const client = conn.connection.getClient();
  if (!saver || saverClient !== client) {
    saver = new MongoDBSaver({
      client,
      dbName: conn.connection.db!.databaseName,
      checkpointCollectionName: CHECKPOINTS,
      checkpointWritesCollectionName: CHECKPOINT_WRITES,
    });
    saverClient = client;
  }
  return saver;
}

/**
 * Keeps only the thread's current checkpoint (the last successful run's). Each holds a full copy of
 * the conversation and older ones are never read (no time travel); this also removes checkpoints
 * that failed or aborted runs saved.
 */
export async function pruneCheckpoints(threadId: string, keepId: string): Promise<void> {
  const db = (await connectDb()).connection.db!;
  const others = { thread_id: threadId, checkpoint_id: { $ne: keepId } };
  await Promise.all([db.collection(CHECKPOINTS).deleteMany(others), db.collection(CHECKPOINT_WRITES).deleteMany(others)]);
}

/** The id of the thread's latest checkpoint, or null when it has none. */
export async function latestCheckpointId(threadId: string): Promise<string | null> {
  const db = (await connectDb()).connection.db!;
  const doc = await db
    .collection(CHECKPOINTS)
    .find({ thread_id: threadId }, { projection: { checkpoint_id: 1 } })
    .sort({ checkpoint_id: -1 })
    .limit(1)
    .next();
  return (doc?.checkpoint_id as string | undefined) ?? null;
}

/**
 * Best-effort cleanup after a failed run: LangGraph still saves a checkpoint when a run with
 * durability "exit" fails or is aborted (on an abort, possibly after the error reached us; that
 * one is ignored because runs start from Thread.checkpointId, and pruned later).
 * Deletes every checkpoint newer than `keepId` (all of them when null).
 */
export async function rollbackCheckpoints(threadId: string, keepId: string | null): Promise<void> {
  const db = (await connectDb()).connection.db!;
  const newer = keepId ? { thread_id: threadId, checkpoint_id: { $gt: keepId } } : { thread_id: threadId };
  await Promise.all([db.collection(CHECKPOINTS).deleteMany(newer), db.collection(CHECKPOINT_WRITES).deleteMany(newer)]);
}

export async function deleteThreadCheckpoints(threadId: string): Promise<void> {
  await (await getCheckpointer()).deleteThread(threadId);
}
