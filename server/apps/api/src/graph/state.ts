import { Annotation } from "@langchain/langgraph";
import type { BetaContentBlockParam, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChatStep, ChunkModality, Source, TranscriptMessage } from "@mrag/shared";
import type { ContextChunk } from "../services/chatService.js";
import type { AgentMessage, AgentTurn } from "./llm.js";

/** Loop limits. */
export const MAX_SEARCHES = 4; // search_knowledge calls per question
export const MAX_REWRITES = 2; // query rewrites per question
export const MAX_ANSWER_RETRIES = 1; // regenerations after a failed answer check
export const MAX_AGENT_TURNS = 8; // hard stop for the agent loop
export const MAX_RESULT_IMAGES = 3; // pictures sent with one search's results
export const MAX_CONTEXT_IMAGES = 40; // pictures in a conversation's history (attachments + results); then results go text-only

export type StepName = ChatStep;

/** An image attached to a question, stored under the thread's blob prefix. */
export type Attachment = { id: string; pathname: string; label?: string };

/** One search_knowledge or search_by_image call being worked on. */
export type ToolCall = {
  id: string;
  kind: "text" | "image";
  /** The query being searched now (the agent's, or a rewrite). For an image search, a description of it. */
  query: string;
  /** search_by_image: an attachment label (image_1) or a chunk id. */
  image?: string;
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
  threadId: Annotation<string>,
  question: Annotation<string>,
  /** Images attached to this question (run input; always passed, [] when none). */
  newImages: replace<Attachment[]>(() => []),
  /** Every image attached in the thread, labelled image_1, image_2, ... Kept across runs. */
  attachments: replace<Attachment[]>(() => []),
  /** The request's documentIds: a hard limit on every search. null = all documents. */
  scope: replace<string[] | null>(() => null),

  /** Conversation with the agent across the whole thread, append-only (thinking blocks are tied to it). */
  messages: replace<AgentMessage[]>(() => []),
  /** Every chunk sent to the agent as a search_result block, in order: citations index into this. */
  results: replace<ContextChunk[]>(() => []),

  /** search_knowledge calls from the last agent turn still to answer, and the results so far. */
  queue: replace<ToolCall[]>(() => []),
  toolResults: replace<BetaToolResultBlockParam[]>(() => []),
  /**
   * Pictures of this turn's image and page results, sent after the tool results in the same user turn
   * (a tool result holding search_result blocks can't also hold images), each labelled with its result's source.
   */
  pictures: replace<BetaContentBlockParam[]>(() => []),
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

  /** This run's step names in order (also sent as SSE step events). */
  steps: replace<StepName[]>(() => []),
  startedAt: replace<string | null>(() => null),
  /** This run's id (run input): the LangSmith trace id and the answer's message id, so ratings can be attached to traces. */
  runId: replace<string | null>(() => null),

  /** Set when the run is done. */
  answer: replace<string | null>(() => null),
  sources: replace<Source[]>(() => []),
  /** The assistant transcript entry this run added. */
  messageId: replace<string | null>(() => null),

  /** What the user sees of the thread, kept across runs. */
  transcript: replace<TranscriptMessage[]>(() => []),
});

export type AgentStateType = typeof AgentState.State;
export type AgentUpdate = typeof AgentState.Update;
