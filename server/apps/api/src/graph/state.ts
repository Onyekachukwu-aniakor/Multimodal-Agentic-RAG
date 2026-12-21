import { Annotation } from "@langchain/langgraph";
import type { BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChunkModality, Source } from "@mrag/shared";
import type { ContextChunk } from "../services/chatService.js";
import type { AgentMessage, AgentTurn } from "./llm.js";

/** Loop limits. */
export const MAX_SEARCHES = 4; // search_knowledge calls per question
export const MAX_REWRITES = 2; // query rewrites per question
export const MAX_ANSWER_RETRIES = 1; // regenerations after a failed answer check
export const MAX_AGENT_TURNS = 8; // hard stop for the agent loop

export type StepName = "search" | "grade" | "rewrite" | "answer" | "check" | "retry";

/** One search_knowledge call being worked on. */
export type ToolCall = {
  id: string;
  /** The query being searched now (the agent's, or a rewrite). */
  query: string;
  modalities?: ChunkModality[];
  documentIds?: string[];
  /** Earlier queries for this call (the agent's, then rewrites). */
  tried: string[];
  /** Why the call can't run (bad input), if so. */
  error?: string;
};

export type CallStatus = "searched" | "invalid" | "limited" | "rewrite_failed";

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old: T, next: T) => next, default: fallback });

export const AgentState = Annotation.Root({
  userId: Annotation<string>,
  question: Annotation<string>,
  /** The request's documentIds: a hard limit on every search. null = all documents. */
  scope: replace<string[] | null>(() => null),

  /** Conversation with the agent, append-only (thinking blocks are tied to it). */
  messages: replace<AgentMessage[]>(() => []),
  /** Every chunk sent to the agent as a search_result block, in order: citations index into this. */
  results: replace<ContextChunk[]>(() => []),

  /** search_knowledge calls from the last agent turn still to answer, and the results so far. */
  queue: replace<ToolCall[]>(() => []),
  toolResults: replace<BetaToolResultBlockParam[]>(() => []),
  /** The current call's new hits, the relevant ones among them, and how it went. */
  hits: replace<ContextChunk[]>(() => []),
  repeats: replace<number>(() => 0),
  relevant: replace<ContextChunk[]>(() => []),
  status: replace<CallStatus | null>(() => null),

  searches: replace<number>(() => 0),
  rewrites: replace<number>(() => 0),
  agentTurns: replace<number>(() => 0),
  answerRetries: replace<number>(() => 0),
  /** The agent's last turn when it answered without calling a tool. */
  lastTurn: replace<AgentTurn | null>(() => null),

  /** Step names in order, for logs and (Phase 5) SSE step events. */
  steps: Annotation<StepName[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),

  /** Set when the run is done. */
  answer: replace<string | null>(() => null),
  sources: replace<Source[]>(() => []),
});

export type AgentStateType = typeof AgentState.State;
export type AgentUpdate = typeof AgentState.Update;
