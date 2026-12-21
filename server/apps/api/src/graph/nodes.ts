import type { BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { CHUNK_MODALITIES } from "@mrag/shared";
import {
  assembleAnswer,
  NO_RESULTS_ANSWER,
  REFUSAL_ANSWER,
  retrieveContext,
  sourceTitle,
  toSearchResult,
} from "../services/chatService.js";
import { callAgent, checkAnswer, gradeChunks, rewriteQuery } from "./llm.js";
import {
  ALREADY_SHOWN_NOTE,
  GAVE_UP_ANSWER,
  nothingFoundNote,
  retryInstruction,
  SEARCH_LIMIT_NOTE,
  SEARCH_TOOL,
  UNRELIABLE_ANSWER,
} from "./prompts.js";
import {
  MAX_AGENT_TURNS,
  MAX_ANSWER_RETRIES,
  MAX_SEARCHES,
  type AgentStateType as S,
  type AgentUpdate,
  type ToolCall,
} from "./state.js";

const objectId = /^[a-f\d]{24}$/i;
const SearchInput = z.object({
  query: z.string().trim().min(1).max(500),
  modalities: z.array(z.enum(CHUNK_MODALITIES)).optional(),
  documentIds: z.array(z.string()).optional(),
});

/** Turns a tool_use block into a call; bad input becomes an error result rather than a crash. */
export function toToolCall(block: { id: string; name: string; input: unknown }): ToolCall {
  if (block.name !== SEARCH_TOOL.name) return { id: block.id, query: "", tried: [], error: `Unknown tool ${block.name}` };
  const parsed = SearchInput.safeParse(block.input);
  if (!parsed.success) return { id: block.id, query: "", tried: [], error: "Invalid input: give a non-empty query." };
  const { query, modalities, documentIds } = parsed.data;
  return {
    id: block.id,
    query,
    tried: [],
    ...(modalities?.length ? { modalities } : {}),
    ...(documentIds?.length ? { documentIds: documentIds.filter((id) => objectId.test(id)) } : {}),
  };
}

/**
 * The documents a call may search: the request's scope is a hard limit, the tool's documentIds can
 * only narrow it. `[]` means nothing is in scope; undefined means all of the user's documents.
 */
export function effectiveScope(scope: string[] | null, requested?: string[]): string[] | undefined {
  if (!requested) return scope ?? undefined;
  return scope ? requested.filter((id) => scope.includes(id)) : requested;
}

/** Claude Sonnet decides: call search_knowledge, or answer. */
export async function agentNode(s: S): Promise<AgentUpdate> {
  if (s.agentTurns >= MAX_AGENT_TURNS) return { answer: GAVE_UP_ANSWER, sources: [] };
  const turn = await callAgent(s.messages);
  const messages = [...s.messages, { role: "assistant" as const, content: turn.content }];
  const agentTurns = s.agentTurns + 1;
  if (turn.stopReason === "refusal") return { messages, agentTurns, answer: REFUSAL_ANSWER, sources: [] };

  const calls = turn.content.flatMap((b) => (b.type === "tool_use" ? [toToolCall(b)] : []));
  if (calls.length) return { messages, agentTurns, queue: calls, toolResults: [], lastTurn: null };
  return { messages, agentTurns, lastTurn: turn, steps: ["answer"] };
}

/** Vector search for the current call (always scoped to the user). */
export async function searchNode(s: S): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const reset = { hits: [], relevant: [], repeats: 0 };
  if (call.error) return { ...reset, status: "invalid" };
  const firstAttempt = call.tried.length === 0;
  if (firstAttempt && s.searches >= MAX_SEARCHES) return { ...reset, status: "limited" };

  const found = await retrieveContext(s.userId, call.query, {
    documentIds: effectiveScope(s.scope, call.documentIds),
    modalities: call.modalities,
  });
  // Chunks the agent already has are not sent again.
  const seen = new Set(s.results.map((r) => r.chunkId));
  const hits = found.filter((h) => !seen.has(h.chunkId));
  return {
    ...reset,
    hits,
    repeats: found.length - hits.length,
    status: "searched",
    searches: firstAttempt ? s.searches + 1 : s.searches,
    steps: ["search"],
  };
}

/** Claude Haiku keeps the hits that are relevant to the query. */
export async function gradeNode(s: S): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const keep = await gradeChunks(
    s.question,
    call.query,
    s.hits.map((h) => ({ title: sourceTitle(h), text: h.text })),
  );
  return { relevant: keep.map((i) => s.hits[i]!), steps: ["grade"] };
}

/** Nothing relevant: Claude Haiku writes a new query, and any modality filter is dropped. */
export async function rewriteNode(s: S): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const tried = [...call.tried, call.query];
  const query = await rewriteQuery(s.question, tried);
  const rewrites = s.rewrites + 1;
  if (!query) return { rewrites, status: "rewrite_failed", steps: ["rewrite"] };
  const next: ToolCall = { ...call, query, tried };
  delete next.modalities; // a rewrite searches every kind of chunk
  return { rewrites, queue: [next, ...s.queue.slice(1)], steps: ["rewrite"] };
}

function toolResultFor(s: S, call: ToolCall): { block: BetaToolResultBlockParam; added: S["results"] } {
  const base = { type: "tool_result" as const, tool_use_id: call.id };
  if (s.status === "invalid") return { block: { ...base, is_error: true, content: call.error ?? "Invalid input." }, added: [] };
  if (s.status === "limited") return { block: { ...base, content: SEARCH_LIMIT_NOTE }, added: [] };
  if (s.relevant.length) return { block: { ...base, content: s.relevant.map(toSearchResult) }, added: s.relevant };
  if (s.repeats > 0) return { block: { ...base, content: ALREADY_SHOWN_NOTE }, added: [] };
  return { block: { ...base, content: nothingFoundNote([...call.tried, call.query]) }, added: [] };
}

/** Records the current call's tool_result; after the last call of the turn, sends them all to the agent. */
export async function respondNode(s: S): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const { block, added } = toolResultFor(s, call);
  const toolResults = [...s.toolResults, block];
  const queue = s.queue.slice(1);
  const done = { hits: [], relevant: [], repeats: 0, status: null, results: [...s.results, ...added] };
  if (queue.length) return { ...done, queue, toolResults };
  return { ...done, queue, toolResults: [], messages: [...s.messages, { role: "user", content: toolResults }] };
}

/**
 * Claude Haiku checks the answer is grounded in its cited sources and answers the question.
 * On failure the answer turn is dropped and the agent tries once more, told what was wrong
 * (a mid-conversation system message, which must follow a user message).
 */
export async function checkNode(s: S): Promise<AgentUpdate> {
  const assembled = assembleAnswer(s.lastTurn?.content ?? [], s.results);
  if (!assembled.answer) return { answer: NO_RESULTS_ANSWER, sources: [] };

  const verdict = await checkAnswer(s.question, assembled.answer, assembled.sources);
  if (verdict.ok) return { ...assembled, steps: ["check"] };
  if (s.answerRetries < MAX_ANSWER_RETRIES) {
    return {
      messages: [...s.messages.slice(0, -1), { role: "system", content: retryInstruction(verdict.problem) }],
      answerRetries: s.answerRetries + 1,
      lastTurn: null,
      steps: ["check", "retry"],
    };
  }
  return { answer: UNRELIABLE_ANSWER, sources: [], steps: ["check"] };
}
