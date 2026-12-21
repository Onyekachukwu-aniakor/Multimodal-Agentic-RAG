import { randomUUID } from "node:crypto";
import type { BetaContentBlockParam, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import { CHUNK_MODALITIES, type ChatStep, type ChatStreamEvent } from "@mrag/shared";
import {
  assembleAnswer,
  NO_RESULTS_ANSWER,
  REFUSAL_ANSWER,
  retrieveContext,
  sourceTitle,
  toSearchResult,
} from "../services/chatService.js";
import { callAgent, checkAnswer, gradeChunks, rewriteQuery, type AgentMessage } from "./llm.js";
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

type Config = LangGraphRunnableConfig;

/** Sends a stream event (only when the run is streamed with the "custom" mode). */
export function emit(config: Config | undefined, event: ChatStreamEvent): void {
  config?.writer?.(event);
}

/** Records step names in state and announces them on the stream. */
function stepUpdate(s: S, config: Config | undefined, ...names: ChatStep[]): ChatStep[] {
  for (const name of names) emit(config, { type: "step", data: { name } });
  return [...s.steps, ...names];
}

/**
 * Makes the saved history safe to continue: a run that died mid-way could leave a trailing
 * `system` retry note (must be followed by an assistant turn) or a `tool_use` without results.
 * Then the new question is added, merged into a trailing user turn if there is one.
 */
export function continueHistory(history: AgentMessage[], question: string): AgentMessage[] {
  const messages = [...history];
  while (messages.at(-1)?.role === "system") messages.pop();
  const last = messages.at(-1);
  if (last?.role === "assistant" && Array.isArray(last.content)) {
    const pending = last.content.flatMap((b) => (b.type === "tool_use" ? [b.id] : []));
    if (pending.length) {
      messages.push({
        role: "user",
        content: pending.map((id) => ({ type: "tool_result" as const, tool_use_id: id, is_error: true, content: "Interrupted." })),
      });
    }
  }
  const tail = messages.at(-1);
  if (tail?.role === "user") {
    const content: BetaContentBlockParam[] = typeof tail.content === "string" ? [{ type: "text", text: tail.content }] : [...tail.content];
    messages[messages.length - 1] = { role: "user", content: [...content, { type: "text", text: question }] };
  } else {
    messages.push({ role: "user", content: question });
  }
  return messages;
}

/** Starts a run on the thread: new question in, per-run fields reset. History, results and transcript carry over. */
export function prepareNode(s: S): AgentUpdate {
  return {
    messages: continueHistory(s.messages, s.question),
    queue: [],
    toolResults: [],
    hits: [],
    repeats: 0,
    relevant: [],
    status: null,
    searches: 0,
    rewrites: 0,
    agentTurns: 0,
    answerRetries: 0,
    lastTurn: null,
    steps: [],
    answer: null,
    sources: [],
    messageId: null,
    startedAt: new Date().toISOString(),
  };
}

/**
 * After a mid-stream fallback, the thinking and tool_use blocks before the last `fallback` block
 * belong to the declined attempt: they are not echoed back (API rule) and their tools don't run.
 */
export function echoable<T extends { type: string }>(content: T[]): T[] {
  const boundary = content.map((b) => b.type).lastIndexOf("fallback");
  if (boundary < 0) return content;
  return content.filter((b, i) => i >= boundary || b.type === "text");
}

/** Claude Sonnet decides: call search_knowledge, or answer. Its text streams as `token` events. */
export async function agentNode(s: S, config?: Config): Promise<AgentUpdate> {
  if (s.agentTurns >= MAX_AGENT_TURNS) return { answer: GAVE_UP_ANSWER, sources: [] };
  const turn = await callAgent(s.messages, {
    signal: config?.signal,
    onText: (text) => emit(config, { type: "token", data: { text } }),
  });
  const content = echoable(turn.content);
  const messages = [...s.messages, { role: "assistant" as const, content }];
  const agentTurns = s.agentTurns + 1;
  if (turn.stopReason === "refusal") return { messages, agentTurns, answer: REFUSAL_ANSWER, sources: [] };

  const calls = content.flatMap((b) => (b.type === "tool_use" ? [toToolCall(b)] : []));
  if (calls.length) return { messages, agentTurns, queue: calls, toolResults: [], lastTurn: null };
  return { messages, agentTurns, lastTurn: { ...turn, content }, steps: stepUpdate(s, config, "answer") };
}

/** Vector search for the current call (always scoped to the user). */
export async function searchNode(s: S, config?: Config): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const steps = stepUpdate(s, config, "search");
  const reset = { hits: [], relevant: [], repeats: 0, steps };
  if (call.error) return { ...reset, status: "invalid" };
  const firstAttempt = call.tried.length === 0;
  if (firstAttempt && s.searches >= MAX_SEARCHES) return { ...reset, status: "limited" };

  const found = await retrieveContext(s.userId, call.query, {
    documentIds: effectiveScope(s.scope, call.documentIds),
    modalities: call.modalities,
  });
  // Chunks the agent already has (this run or earlier in the thread) are not sent again.
  const seen = new Set(s.results.map((r) => r.chunkId));
  const hits = found.filter((h) => !seen.has(h.chunkId));
  return {
    ...reset,
    hits,
    repeats: found.length - hits.length,
    status: "searched",
    searches: firstAttempt ? s.searches + 1 : s.searches,
  };
}

/** Claude Haiku keeps the hits that are relevant to the query. */
export async function gradeNode(s: S, config?: Config): Promise<AgentUpdate> {
  const steps = stepUpdate(s, config, "grade");
  const call = s.queue[0]!;
  const keep = await gradeChunks(
    s.question,
    call.query,
    s.hits.map((h) => ({ title: sourceTitle(h), text: h.text })),
  );
  return { relevant: keep.map((i) => s.hits[i]!), steps };
}

/** Nothing relevant: Claude Haiku writes a new query, and any modality filter is dropped. */
export async function rewriteNode(s: S, config?: Config): Promise<AgentUpdate> {
  const steps = stepUpdate(s, config, "rewrite");
  const call = s.queue[0]!;
  const tried = [...call.tried, call.query];
  const query = await rewriteQuery(s.question, tried);
  const rewrites = s.rewrites + 1;
  if (!query) return { rewrites, status: "rewrite_failed", steps };
  const next: ToolCall = { ...call, query, tried };
  delete next.modalities; // a rewrite searches every kind of chunk
  return { rewrites, queue: [next, ...s.queue.slice(1)], steps };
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
export async function checkNode(s: S, config?: Config): Promise<AgentUpdate> {
  const assembled = assembleAnswer(s.lastTurn?.content ?? [], s.results);
  if (!assembled.answer) return { answer: NO_RESULTS_ANSWER, sources: [] };

  const steps = stepUpdate(s, config, "check");
  const verdict = await checkAnswer(s.question, assembled.answer, assembled.sources, s.transcript);
  if (verdict.ok) return { ...assembled, steps };
  if (s.answerRetries < MAX_ANSWER_RETRIES) {
    return {
      messages: [...s.messages.slice(0, -1), { role: "system", content: retryInstruction(verdict.problem) }],
      answerRetries: s.answerRetries + 1,
      lastTurn: null,
      steps: stepUpdate({ ...s, steps }, config, "retry"),
    };
  }
  return { answer: UNRELIABLE_ANSWER, sources: [], steps };
}

/** Adds the question and the final answer to the thread's display transcript. */
export function finishNode(s: S): AgentUpdate {
  const messageId = randomUUID();
  const answer = s.answer ?? NO_RESULTS_ANSWER;
  return {
    messageId,
    transcript: [
      ...s.transcript,
      { id: randomUUID(), role: "user", content: s.question, createdAt: s.startedAt ?? new Date().toISOString() },
      { id: messageId, role: "assistant", content: answer, sources: s.sources, createdAt: new Date().toISOString() },
    ],
  };
}
