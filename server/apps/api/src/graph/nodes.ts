import { randomUUID } from "node:crypto";
import type { BetaContentBlockParam, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import { CHUNK_MODALITIES, type ChatStep, type ChatStreamEvent, type ChunkModality } from "@mrag/shared";
import { Chunk, embedImage } from "@mrag/core";
import { copyBlob, readBlob, threadPrefix } from "../services/blobStore.js";
import {
  assembleAnswer,
  NO_RESULTS_ANSWER,
  REFUSAL_ANSWER,
  retrieveByVector,
  retrieveContext,
  sourceTitle,
  toSearchResult,
  type ContextChunk,
} from "../services/chatService.js";
import { countImages, hydrateImages, imageRef } from "./images.js";
import { callAgent, checkAnswer, gradeChunks, rewriteQuery, type AgentMessage, type PromptImage } from "./llm.js";
import {
  ALREADY_SHOWN_NOTE,
  GAVE_UP_ANSWER,
  IMAGE_SEARCH_TOOL,
  nothingFoundNote,
  retryInstruction,
  SEARCH_LIMIT_NOTE,
  SEARCH_TOOL,
  UNRELIABLE_ANSWER,
} from "./prompts.js";
import {
  MAX_AGENT_TURNS,
  MAX_ANSWER_RETRIES,
  MAX_CONTEXT_IMAGES,
  MAX_RESULT_IMAGES,
  MAX_SEARCHES,
  type AgentStateType as S,
  type AgentUpdate,
  type Attachment,
  type ToolCall,
} from "./state.js";

const objectId = /^[a-f\d]{24}$/i;
const scopeFields = {
  modalities: z.array(z.enum(CHUNK_MODALITIES)).optional(),
  documentIds: z.array(z.string()).optional(),
};
const SearchInput = z.object({ query: z.string().trim().min(1).max(500), ...scopeFields });
const ImageSearchInput = z.object({ image: z.string().trim().min(1).max(200), ...scopeFields });

/** An attachment label (image_2) or a chunk id (bare, `chunk:<id>`, or a whole result source); null if neither. */
export function parseImageRef(raw: string): string | null {
  const label = /^image_(\d{1,3})$/i.exec(raw.trim());
  if (label) return `image_${Number(label[1])}`;
  const chunk = /(?:^|chunk:)([a-f\d]{24})$/i.exec(raw.trim());
  return chunk ? chunk[1]!.toLowerCase() : null;
}

function scope(modalities?: ChunkModality[], documentIds?: string[]) {
  return {
    ...(modalities?.length ? { modalities } : {}),
    ...(documentIds?.length ? { documentIds: documentIds.filter((id) => objectId.test(id)) } : {}),
  };
}

/** Turns a tool_use block into a call; bad input becomes an error result rather than a crash. */
export function toToolCall(block: { id: string; name: string; input: unknown }): ToolCall {
  const bad = (error: string): ToolCall => ({ id: block.id, kind: "text", query: "", tried: [], error });
  if (block.name === SEARCH_TOOL.name) {
    const parsed = SearchInput.safeParse(block.input);
    if (!parsed.success) return bad("Invalid input: give a non-empty query.");
    const { query, modalities, documentIds } = parsed.data;
    return { id: block.id, kind: "text", query, tried: [], ...scope(modalities, documentIds) };
  }
  if (block.name === IMAGE_SEARCH_TOOL.name) {
    const parsed = ImageSearchInput.safeParse(block.input);
    const image = parsed.success ? parseImageRef(parsed.data.image) : null;
    if (!parsed.success || !image) return bad("Invalid input: `image` must be an attached image's label (image_1) or a result's chunk id.");
    const { modalities, documentIds } = parsed.data;
    return { id: block.id, kind: "image", query: `content like ${image}`, image, tried: [], ...scope(modalities, documentIds) };
  }
  return bad(`Unknown tool ${block.name}`);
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
export function continueHistory(history: AgentMessage[], question: string, images: Attachment[] = []): AgentMessage[] {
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
  // Attached images come first, each after its label; the image bytes are loaded per call (images.ts).
  const turn: BetaContentBlockParam[] = [
    ...images.flatMap((a): BetaContentBlockParam[] => [{ type: "text", text: `${a.label}:` }, imageRef(a.pathname)]),
    { type: "text", text: question },
  ];
  const tail = messages.at(-1);
  if (tail?.role === "user") {
    const content: BetaContentBlockParam[] = typeof tail.content === "string" ? [{ type: "text", text: tail.content }] : [...tail.content];
    messages[messages.length - 1] = { role: "user", content: [...content, ...turn] };
  } else {
    messages.push({ role: "user", content: images.length ? turn : question });
  }
  return messages;
}

/** Starts a run on the thread: new question in, per-run fields reset. History, results and transcript carry over. */
export function prepareNode(s: S): AgentUpdate {
  const first = s.attachments.length;
  const labelled = s.newImages.map((a, i) => ({ ...a, label: `image_${first + i + 1}` }));
  return {
    messages: continueHistory(s.messages, s.question, labelled),
    attachments: [...s.attachments, ...labelled],
    queue: [],
    toolResults: [],
    pictures: [],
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
  const turn = await callAgent(await hydrateImages(s.messages), {
    signal: config?.signal,
    onText: (text) => emit(config, { type: "token", data: { text } }),
  });
  const content = echoable(turn.content);
  const messages = [...s.messages, { role: "assistant" as const, content }];
  const agentTurns = s.agentTurns + 1;
  if (turn.stopReason === "refusal") return { messages, agentTurns, answer: REFUSAL_ANSWER, sources: [] };

  const calls = content.flatMap((b) => (b.type === "tool_use" ? [toToolCall(b)] : []));
  if (calls.length) return { messages, agentTurns, queue: calls, toolResults: [], pictures: [], lastTurn: null };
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

  const documentIds = effectiveScope(s.scope, call.documentIds);
  let found: ContextChunk[];
  if (call.kind === "image") {
    const q = await imageQuery(s, call.image!);
    if (typeof q === "string") return { ...reset, status: "invalid", queue: [{ ...call, error: q }, ...s.queue.slice(1)] };
    found = await retrieveByVector(s.userId, q.vector, { documentIds, modalities: call.modalities, excludeChunkIds: q.exclude });
  } else {
    found = await retrieveContext(s.userId, call.query, { documentIds, modalities: call.modalities });
  }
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

/** The vector to search with for search_by_image: an attachment's embedding, or a stored chunk's. A string is an error for the agent. */
async function imageQuery(s: S, ref: string): Promise<{ vector: number[]; exclude?: string[] } | string> {
  if (ref.startsWith("image_")) {
    const a = s.attachments.find((x) => x.label === ref);
    if (!a) return `There is no ${ref} in this conversation.`;
    return { vector: await embedImage(await readBlob(a.pathname), "image/jpeg") };
  }
  const chunk = await Chunk.findOne(
    { _id: ref, userId: s.userId, modality: { $in: ["image", "pdf_page", "video"] }, embedding: { $exists: true } },
    { embedding: 1 },
  ).lean();
  if (!chunk?.embedding?.length) return "No image, PDF page or video result has that chunk id.";
  return { vector: chunk.embedding, exclude: [ref] };
}

/** A small picture for a helper model; null if it can't be read (best effort). */
async function picture(pathname: string | undefined, mediaType: PromptImage["mediaType"]): Promise<PromptImage | null> {
  if (!pathname) return null;
  try {
    return { data: await readBlob(pathname), mediaType };
  } catch (err) {
    console.error("Couldn't read an image for a helper model", err);
    return null;
  }
}

/** What an image search started from, for the grader: the attachment, or the chunk's thumbnail. */
async function queryPicture(s: S, ref: string): Promise<PromptImage | null> {
  if (ref.startsWith("image_")) return picture(s.attachments.find((x) => x.label === ref)?.pathname, "image/jpeg");
  const chunk = await Chunk.findOne({ _id: ref, userId: s.userId }, { thumbnailUrl: 1 }).lean();
  return picture(chunk?.thumbnailUrl ?? undefined, "image/webp");
}

/** Claude Haiku keeps the hits that are relevant to the query, looking at thumbnails of image and page hits. */
export async function gradeNode(s: S, config?: Config): Promise<AgentUpdate> {
  const steps = stepUpdate(s, config, "grade");
  const call = s.queue[0]!;
  const [thumbs, queryImage] = await Promise.all([
    Promise.all(s.hits.map((h) => picture(h.thumbnailUrl, "image/webp"))),
    call.kind === "image" ? queryPicture(s, call.image!) : null,
  ]);
  const keep = await gradeChunks(
    s.question,
    call.query,
    s.hits.map((h, i) => ({ title: sourceTitle(h), text: h.text, ...(thumbs[i] ? { image: thumbs[i] } : {}) })),
    queryImage ?? undefined,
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

/**
 * Pictures of relevant image and rendered-page chunks (up to MAX_RESULT_IMAGES per search and
 * MAX_CONTEXT_IMAGES per conversation), each after a label naming its result's source. Each picture
 * is copied under the thread's prefix first, so the history stays readable if the document is deleted.
 */
async function resultPictures(s: S, chunks: ContextChunk[]): Promise<BetaContentBlockParam[]> {
  const budget = Math.max(0, Math.min(MAX_RESULT_IMAGES, MAX_CONTEXT_IMAGES - countImages(s.messages, s.pictures)));
  const withPicture = chunks.filter((c) => c.imageUrl).slice(0, budget);
  const copied = new Map<string, string>();
  await Promise.all(
    withPicture.map(async (c) => {
      const pathname = `${threadPrefix(s.userId, s.threadId)}context/${c.chunkId}.jpg`;
      try {
        await copyBlob(c.imageUrl!, pathname, "image/jpeg");
        copied.set(c.chunkId, pathname);
      } catch (err) {
        console.error("Couldn't copy a result image; sending text only", err);
      }
    }),
  );
  return chunks.flatMap((c): BetaContentBlockParam[] => {
    const pathname = copied.get(c.chunkId);
    if (!pathname) return [];
    const { source, title } = toSearchResult(c);
    const what = c.modality === "video" ? "Three keyframes, left to right, of" : "Picture of";
    return [{ type: "text", text: `${what} the search result "${title}" (${source}):` }, imageRef(pathname)];
  });
}

function toolResultFor(s: S, call: ToolCall): { block: BetaToolResultBlockParam; added: S["results"] } {
  const base = { type: "tool_result" as const, tool_use_id: call.id };
  if (s.status === "invalid") return { block: { ...base, is_error: true, content: call.error ?? "Invalid input." }, added: [] };
  if (s.status === "limited") return { block: { ...base, content: SEARCH_LIMIT_NOTE }, added: [] };
  if (s.relevant.length) return { block: { ...base, content: s.relevant.map(toSearchResult) }, added: s.relevant };
  if (s.repeats > 0) return { block: { ...base, content: ALREADY_SHOWN_NOTE }, added: [] };
  const tried = call.kind === "image" ? [call.query] : [...call.tried, call.query];
  return { block: { ...base, content: nothingFoundNote(tried) }, added: [] };
}

/**
 * Records the current call's tool_result; after the last call of the turn, sends them all to the agent,
 * followed by the pictures of image and page results (tool results come first in a user turn).
 */
export async function respondNode(s: S): Promise<AgentUpdate> {
  const call = s.queue[0]!;
  const { block, added } = toolResultFor(s, call);
  const toolResults = [...s.toolResults, block];
  const pictures = [...s.pictures, ...(await resultPictures(s, added))];
  const queue = s.queue.slice(1);
  const done = { hits: [], relevant: [], repeats: 0, status: null, results: [...s.results, ...added] };
  if (queue.length) return { ...done, queue, toolResults, pictures };
  return {
    ...done,
    queue,
    toolResults: [],
    pictures: [],
    messages: [...s.messages, { role: "user", content: [...toolResults, ...pictures] }],
  };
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
  const verdict = await checkAnswer(s.question, assembled.answer, assembled.sources, s.transcript, await checkPictures(s, assembled.sources));
  if (verdict.ok) return { ...assembled, steps };
  console.warn(`Answer check failed (attempt ${s.answerRetries + 1}): ${verdict.problem}`);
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

/** Pictures for the answer check: this question's attachments, and the pictures of cited image and page sources. */
const MAX_CHECK_PICTURES = 4;
async function checkPictures(s: S, sources: { chunkId: string }[]) {
  const attached = (await Promise.all(s.newImages.map((a) => picture(a.pathname, "image/jpeg")))).filter((p) => p !== null);
  const byId = new Map(s.results.map((r) => [r.chunkId, r]));
  const cited = sources
    .map((src, i) => ({ n: i + 1, path: byId.get(src.chunkId)?.imageUrl }))
    .filter((c) => c.path)
    .slice(0, Math.max(0, MAX_CHECK_PICTURES - attached.length));
  const loaded = await Promise.all(cited.map(async (c) => [c.n, await picture(c.path, "image/jpeg")] as const));
  return { attached, sources: new Map(loaded.filter((e): e is [number, PromptImage] => e[1] !== null)) };
}

/** Adds the question and the final answer to the thread's display transcript. */
export function finishNode(s: S): AgentUpdate {
  const messageId = s.runId ?? randomUUID();
  const answer = s.answer ?? NO_RESULTS_ANSWER;
  return {
    messageId,
    transcript: [
      ...s.transcript,
      {
        id: randomUUID(),
        role: "user",
        content: s.question,
        ...(s.newImages.length ? { images: s.newImages.map((a) => ({ id: a.id })) } : {}),
        createdAt: s.startedAt ?? new Date().toISOString(),
      },
      { id: messageId, role: "assistant", content: answer, sources: s.sources, createdAt: new Date().toISOString() },
    ],
  };
}
