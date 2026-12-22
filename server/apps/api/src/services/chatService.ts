import { DocumentModel, embedText } from "@mrag/core";
import { formatTimestamp, type ChatResponse, type ChunkModality, type Source } from "@mrag/shared";
import { ragSettings } from "../config.js";
import { hybridSearch, vectorSearch, type ScoredChunk } from "./retrieval.js";
import { traced } from "./tracing.js";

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
  /** Private Blob pathnames (server-side only; sources expose API paths instead). */
  imageUrl?: string;
  thumbnailUrl?: string;
  mediaUrl?: string;
};

export type RetrieveOptions = {
  documentIds?: string[];
  modalities?: ChunkModality[];
  limit?: number;
  excludeChunkIds?: string[];
};

/** What a retriever span shows in LangSmith: each chunk's source and the start of its text. */
const traceDocs = (chunks: ContextChunk[]) => ({
  documents: chunks.map((c) => ({ page_content: c.text.slice(0, 500), metadata: { source: sourceTitle(c), chunkId: c.chunkId, score: c.score } })),
});

/**
 * Embeds the query and returns the user's best-matching chunks that have text: hybrid (vector + full-text,
 * fused by rank) or vector only, per RETRIEVAL_MODE.
 * `documentIds: []` means "no documents in scope" and returns nothing (an empty filter would search everything).
 */
export const retrieveContext = traced(
  "retrieve",
  "retriever",
  async (userId: string, query: string, opts: RetrieveOptions = {}): Promise<ContextChunk[]> => {
    if (opts.documentIds && opts.documentIds.length === 0) return [];
    const { retrievalMode, topK } = ragSettings();
    const params = {
      userId,
      queryVector: await embedText(query),
      limit: opts.limit ?? topK,
      documentIds: opts.documentIds,
      modalities: opts.modalities,
      excludeChunkIds: opts.excludeChunkIds,
    };
    return withDocuments(userId, retrievalMode === "hybrid" ? await hybridSearch({ ...params, query }) : await vectorSearch(params));
  },
  traceDocs,
);

/** Like retrieveContext, from a query vector (e.g. an image's embedding). Always vector search: there are no words to match. */
export const retrieveByVector = traced(
  "retrieve_by_vector",
  "retriever",
  async (userId: string, queryVector: number[], opts: RetrieveOptions = {}): Promise<ContextChunk[]> => {
    if (opts.documentIds && opts.documentIds.length === 0) return [];
    const hits = await vectorSearch({
      userId,
      queryVector,
      limit: opts.limit ?? ragSettings().topK,
      documentIds: opts.documentIds,
      modalities: opts.modalities,
      excludeChunkIds: opts.excludeChunkIds,
    });
    return withDocuments(userId, hits);
  },
  traceDocs,
);

/** Adds filenames, and drops chunks without text or whose document is being deleted. */
async function withDocuments(userId: string, found: ScoredChunk[]): Promise<ContextChunk[]> {
  const hits = found.filter((h) => h.text?.trim());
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
        ...mediaPaths(h),
      },
    ];
  });
}

function mediaPaths(h: Pick<ScoredChunk, "imageUrl" | "thumbnailUrl" | "mediaUrl">) {
  return {
    ...(h.imageUrl ? { imageUrl: h.imageUrl } : {}),
    ...(h.thumbnailUrl ? { thumbnailUrl: h.thumbnailUrl } : {}),
    ...(h.mediaUrl ? { mediaUrl: h.mediaUrl } : {}),
  };
}

/** Paragraphs become separate text blocks, so citations point at a paragraph rather than a whole chunk. */
export function splitParagraphs(text: string): string[] {
  const parts = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [text.trim()];
}

export function sourceTitle(c: Pick<ContextChunk, "filename" | "page" | "modality" | "startSec" | "endSec">): string {
  if (c.page != null) return `${c.filename}, page ${c.page}`;
  if ((c.modality === "audio" || c.modality === "video") && c.startSec != null) {
    const end = c.endSec != null ? `–${formatTimestamp(c.endSec)}` : "";
    return `${c.filename}, ${c.modality} ${formatTimestamp(c.startSec)}${end}`;
  }
  return c.modality === "image" ? `${c.filename} (image)` : c.filename;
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
    // API paths, fetched by the browser with its access token (blob URLs never leave the server).
    ...(c.thumbnailUrl ? { thumbnailUrl: `/media/${c.chunkId}/thumbnail` } : {}),
    ...(c.mediaUrl ? { mediaUrl: `/media/${c.chunkId}` } : {}),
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
