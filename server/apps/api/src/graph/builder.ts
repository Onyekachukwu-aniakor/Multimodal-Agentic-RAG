import { END, START, StateGraph } from "@langchain/langgraph";
import type { ChatStreamEvent, Source } from "@mrag/shared";
import { randomUUID } from "node:crypto";
import { traceCallbacks } from "../services/tracing.js";
import { getCheckpointer, latestCheckpointId, rollbackCheckpoints } from "./checkpointer.js";
import { agentNode, checkNode, finishNode, gradeNode, prepareNode, respondNode, rewriteNode, searchNode } from "./nodes.js";
import { AgentState, MAX_REWRITES, type AgentStateType as S, type Attachment, type StepName } from "./state.js";

/**
 * No new relevant hits. If the search also matched chunks the agent already has, say so (it has
 * candidates; rewriting would waste time). Otherwise rewrite while the question's budget lasts.
 * An image search has no words to rewrite.
 */
const rewriteOrRespond = (s: S) =>
  s.queue[0]?.kind === "image" || s.repeats > 0 || s.rewrites >= MAX_REWRITES ? "respond" : "rewrite";

/**
 * prepare → agent ─┬─ tool calls ─→ search ─→ grade ─→ respond ─→ (next call: search | all done: agent)
 *                  │                   └───────┴──→ rewrite ─→ search   (no relevant hits, up to MAX_REWRITES per question)
 *                  ├─ answer ─→ check ─→ finish | agent (one retry with feedback)
 *                  └─ refusal / turn limit ─→ finish
 */
export function buildAgentGraph() {
  return new StateGraph(AgentState)
    .addNode("prepare", prepareNode)
    .addNode("agent", agentNode)
    .addNode("search", searchNode)
    .addNode("grade", gradeNode)
    .addNode("rewrite", rewriteNode)
    .addNode("respond", respondNode)
    .addNode("check", checkNode)
    .addNode("finish", finishNode)
    .addEdge(START, "prepare")
    .addEdge("prepare", "agent")
    .addConditionalEdges("agent", (s) => (s.answer != null ? "finish" : s.queue.length ? "search" : "check"), ["search", "check", "finish"])
    .addConditionalEdges("search", (s) => (s.status !== "searched" ? "respond" : s.hits.length ? "grade" : rewriteOrRespond(s)), [
      "grade",
      "rewrite",
      "respond",
    ])
    .addConditionalEdges("grade", (s) => (s.relevant.length ? "respond" : rewriteOrRespond(s)), ["rewrite", "respond"])
    .addConditionalEdges("rewrite", (s) => (s.status === "rewrite_failed" ? "respond" : "search"), ["search", "respond"])
    .addConditionalEdges("respond", (s) => (s.queue.length ? "search" : "agent"), ["search", "agent"])
    .addConditionalEdges("check", (s) => (s.answer != null ? "finish" : "agent"), ["agent", "finish"])
    .addEdge("finish", END);
}

async function getGraph() {
  // Compiled per checkpointer instance (cheap); the checkpointer follows the cached DB connection.
  return buildAgentGraph().compile({ checkpointer: await getCheckpointer() });
}

export type AgentRunInput = {
  threadId: string;
  /** The thread's last good checkpoint (Thread.checkpointId); null for a new thread. */
  fromCheckpointId?: string | null;
  userId: string;
  question: string;
  documentIds?: string[];
  /** Images attached to this question, already stored under the thread's prefix. */
  images?: Attachment[];
  signal?: AbortSignal;
  /** When set, the run is streamed and `step` / `token` events are passed here. */
  onEvent?: (event: ChatStreamEvent) => void;
  /** Extra LangSmith tags and metadata (e.g. the eval variant). */
  trace?: { tags?: string[]; metadata?: Record<string, unknown> };
};
export type AgentRunResult = { answer: string; sources: Source[]; messageId: string; steps: StepName[]; checkpointId: string };

/**
 * Runs the agent for one question on a thread, starting from the thread's last good checkpoint.
 * State is saved once at the end (durability "exit"); the new checkpoint's id is returned for the
 * caller to record. A failed or aborted run is rolled back (best effort), and since runs always
 * start from the recorded checkpoint, anything it left is never used. The caller must already have
 * checked that the thread belongs to `userId` and hold its run lock.
 */
export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const graph = await getGraph();
  const from = input.fromCheckpointId ?? null;
  // The run id names the LangSmith trace and becomes the answer's message id (finishNode).
  const runId = randomUUID();
  const config = {
    configurable: { thread_id: input.threadId, ...(from ? { checkpoint_id: from } : {}) },
    recursionLimit: 100,
    durability: "exit" as const,
    signal: input.signal,
    runId,
    runName: "chat",
    callbacks: traceCallbacks(),
    tags: input.trace?.tags ?? [],
    // The user's id (never their email) and the thread, to find traces; the question is in the inputs.
    metadata: { user_id: input.userId, thread_id: input.threadId, ...input.trace?.metadata },
  };
  // Every per-run input is passed each time (also when empty): a value left out would carry over from the checkpoint.
  const start = {
    userId: input.userId,
    threadId: input.threadId,
    question: input.question,
    scope: input.documentIds ?? null,
    newImages: input.images ?? [],
    runId,
  };

  try {
    let final: S | undefined;
    if (input.onEvent) {
      const stream = await graph.stream(start, { ...config, streamMode: ["custom", "values"] });
      // Read as [mode, chunk] pairs without relying on the inferred tuple type (it differs under
      // the CommonJS type resolution Vercel builds with).
      for await (const item of stream as AsyncIterable<unknown>) {
        const [mode, chunk] = item as [string, unknown];
        if (mode === "custom") input.onEvent(chunk as ChatStreamEvent);
        else if (mode === "values") final = chunk as S;
      }
    } else {
      final = await graph.invoke(start, config);
    }
    if (!final?.messageId) throw new Error("Agent run ended without an answer");
    const checkpointId = await latestCheckpointId(input.threadId);
    if (!checkpointId) throw new Error("Agent run saved no checkpoint");
    return { answer: final.answer ?? "", sources: final.sources, messageId: final.messageId, steps: final.steps, checkpointId };
  } catch (err) {
    await rollbackCheckpoints(input.threadId, from).catch((e: unknown) => console.error("Checkpoint rollback failed", e));
    throw err;
  }
}

/** The thread's transcript at its last good checkpoint (empty if none). The caller checks ownership. */
export async function getTranscript(threadId: string, checkpointId: string | null | undefined) {
  if (!checkpointId) return [];
  const graph = await getGraph();
  const snapshot = await graph.getState({ configurable: { thread_id: threadId, checkpoint_id: checkpointId } });
  return (snapshot.values as Partial<S>).transcript ?? [];
}
