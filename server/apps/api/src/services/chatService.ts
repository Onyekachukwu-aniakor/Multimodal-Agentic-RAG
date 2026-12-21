import { DocumentModel, embedText } from "@mrag/core";
import type { ChatResponse, ChunkModality, Source } from "@mrag/shared";
import { vectorSearch } from "./retrieval.js";

/** How many chunks one search returns. */
export const TOP_K = 8;

export const NO_RESULTS_ANSWER =
  "I couldn't find anything in your documents about that. Try rephrasing the question, or upload a document that covers it.";
export const REFUSAL_ANSWER = "I can't help with that request.";


/** A retrieved chunk, ready to show Claude and to return as a source. */
export type ContextChunk = {
  chunkId: string;
  documentId: string;
  filename: string;
  modality: ChunkModality;
  text: string;
  page?: number;
  startSec?: number;
  endSec?: number;
  score: number;
};

export type RetrieveOptions = { documentIds?: string[]; modalities?: ChunkModality[]; limit?: number };

/**
 * Embeds the query and returns the user's best-matching chunks that have text.
 * `documentIds: []` means "no documents in scope" and returns nothing (an empty filter would search everything).
 */
export async function retrieveContext(userId: string, query: string, opts: RetrieveOptions = {}): Promise<ContextChunk[]> {
  if (opts.documentIds && opts.documentIds.length === 0) return [];
  const queryVector = await embedText(query);
  const hits = (
    await vectorSearch({ userId, queryVector, limit: opts.limit ?? TOP_K, documentIds: opts.documentIds, modalities: opts.modalities })
  ).filter((h) => h.text?.trim());
  if (hits.length === 0) return [];

  // Filenames, and drop chunks whose document is being deleted.
  const docIds = [...new Set(hits.map((h) => h.documentId.toString()))];
  const docs = await DocumentModel.find({ _id: { $in: docIds }, userId, status: { $ne: "deleting" } }, { filename: 1 }).lean();
  const filenames = new Map(docs.map((d) => [d._id.toString(), d.filename]));

  return hits.flatMap((h) => {
    const filename = filenames.get(h.documentId.toString());
    if (!filename) return [];
    return [
      {
        chunkId: h._id.toString(),
        documentId: h.documentId.toString(),
        filename,
        modality: h.modality,
        text: h.text,
        ...(h.page != null ? { page: h.page } : {}),
        ...(h.startSec != null ? { startSec: h.startSec } : {}),
        ...(h.endSec != null ? { endSec: h.endSec } : {}),
        score: h.score,
      },
    ];
  });
}

/** Paragraphs become separate text blocks, so citations point at a paragraph rather than a whole chunk. */
export function splitParagraphs(text: string): string[] {
  const parts = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [text.trim()];
}

export function sourceTitle(c: Pick<ContextChunk, "filename" | "page">): string {
  return c.page != null ? `${c.filename}, page ${c.page}` : c.filename;
}

/** A chunk as a citable `search_result` block. The source names the document so the agent can narrow a search to it. */
export function toSearchResult(c: ContextChunk) {
  return {
    type: "search_result" as const,
    source: `document:${c.documentId}#chunk:${c.chunkId}`,
    title: sourceTitle(c),
    content: splitParagraphs(c.text).map((text) => ({ type: "text" as const, text })),
    citations: { enabled: true },
  };
}

// Structural types for the parts of Claude's response we read.
type CitationLike = { type: string; search_result_index?: number };
export type BlockLike = { type: string; text?: string; citations?: CitationLike[] | null };

function toSource(c: ContextChunk): Source {
  return {
    chunkId: c.chunkId,
    documentId: c.documentId,
    filename: c.filename,
    modality: c.modality,
    text: c.text,
    ...(c.page != null ? { page: c.page } : {}),
    ...(c.startSec != null ? { startSec: c.startSec } : {}),
    ...(c.endSec != null ? { endSec: c.endSec } : {}),
    score: c.score,
  };
}

/**
 * Joins Claude's text blocks into one answer. `results` lists every search_result block sent in the
 * conversation, in order (citations point at them by index). A cited block gets `[n]` markers after it;
 * sources are the cited chunks in order of first citation, so `[n]` is `sources[n - 1]`.
 */
export function assembleAnswer(content: BlockLike[], results: ContextChunk[]): Pick<ChatResponse, "answer" | "sources"> {
  const cited: number[] = []; // indexes into results, in first-cited order
  let answer = "";
  for (const block of content) {
    if (block.type !== "text" || !block.text) continue;
    const markers = new Set<number>();
    for (const c of block.citations ?? []) {
      const i = c.search_result_index;
      if (c.type !== "search_result_location" || i == null || !results[i]) continue;
      if (!cited.includes(i)) cited.push(i);
      markers.add(cited.indexOf(i) + 1);
    }
    if (markers.size === 0) {
      answer += block.text;
      continue;
    }
    const body = block.text.replace(/\s+$/, "");
    const trailing = block.text.slice(body.length);
    answer += body + [...markers].sort((a, b) => a - b).map((n) => `[${n}]`).join("") + trailing;
  }
  return { answer: answer.trim(), sources: cited.map((i) => toSource(results[i]!)) };
}
