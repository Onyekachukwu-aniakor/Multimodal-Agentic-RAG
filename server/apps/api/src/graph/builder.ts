import { END, START, StateGraph } from "@langchain/langgraph";
import type { ChatResponse } from "@mrag/shared";
import { agentNode, checkNode, gradeNode, respondNode, rewriteNode, searchNode } from "./nodes.js";
import { AgentState, MAX_REWRITES, type AgentStateType as S, type StepName } from "./state.js";

/**
 * No new relevant hits. If the search also matched chunks the agent already has, say so (it has
 * candidates; rewriting would waste time). Otherwise rewrite while the question's budget lasts.
 */
const rewriteOrRespond = (s: S) => (s.repeats > 0 || s.rewrites >= MAX_REWRITES ? "respond" : "rewrite");

/**
 * agent ─┬─ tool calls ─→ search ─→ grade ─→ respond ─→ (next call: search | all done: agent)
 *        │                   └───────┴──→ rewrite ─→ search   (no relevant hits, up to MAX_REWRITES per question)
 *        └─ answer ─→ check ─→ END | agent (one retry with feedback)
 */
export function buildAgentGraph() {
  return new StateGraph(AgentState)
    .addNode("agent", agentNode)
    .addNode("search", searchNode)
    .addNode("grade", gradeNode)
    .addNode("rewrite", rewriteNode)
    .addNode("respond", respondNode)
    .addNode("check", checkNode)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", (s) => (s.answer != null ? END : s.queue.length ? "search" : "check"), ["search", "check", END])
    .addConditionalEdges(
      "search",
      (s) => {
        if (s.status !== "searched") return "respond";
        return s.hits.length ? "grade" : rewriteOrRespond(s);
      },
      ["grade", "rewrite", "respond"],
    )
    .addConditionalEdges("grade", (s) => (s.relevant.length ? "respond" : rewriteOrRespond(s)), ["rewrite", "respond"])
    .addConditionalEdges("rewrite", (s) => (s.status === "rewrite_failed" ? "respond" : "search"), ["search", "respond"])
    .addConditionalEdges("respond", (s) => (s.queue.length ? "search" : "agent"), ["search", "agent"])
    .addConditionalEdges("check", (s) => (s.answer != null ? END : "agent"), ["agent", END])
    .compile();
}

let graph: ReturnType<typeof buildAgentGraph> | undefined;

export type AgentRunInput = { userId: string; question: string; documentIds?: string[] };
export type AgentRunResult = Pick<ChatResponse, "answer" | "sources"> & { steps: StepName[] };

/** Runs the agent for one question (Phase 4: no history; the checkpointer arrives in Phase 5). */
export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  graph ??= buildAgentGraph();
  const final = await graph.invoke(
    {
      userId: input.userId,
      question: input.question,
      scope: input.documentIds ?? null,
      messages: [{ role: "user", content: input.question }],
    },
    { recursionLimit: 100 },
  );
  return { answer: final.answer ?? "", sources: final.sources, steps: final.steps };
}
