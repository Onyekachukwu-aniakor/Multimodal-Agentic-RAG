import { Types, type PipelineStage } from "mongoose";
import type { ChunkModality } from "@mrag/shared";
import { Chunk } from "@mrag/core";

export const VECTOR_INDEX = "chunk_vector";
export const TEXT_INDEX = "chunk_text";

/** Fields every search returns (never the embedding). */
const RESULT_FIELDS = { documentId: 1, modality: 1, text: 1, page: 1, startSec: 1, endSec: 1, mediaUrl: 1, imageUrl: 1, thumbnailUrl: 1 } as const;

export type VectorSearchParams = {
  /** Required: results are always limited to this user's chunks. */
  userId: string;
  queryVector: number[];
  limit?: number;
  modalities?: ChunkModality[];
  documentIds?: string[];
  /** Chunks to leave out (e.g. the image a search_by_image call started from). */
  excludeChunkIds?: string[];
};

export type ScoredChunk = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  modality: ChunkModality;
  text: string;
  page?: number;
  startSec?: number;
  endSec?: number;
  mediaUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  score: number;
};

/**
 * Builds the $vectorSearch pipeline. The userId filter is always included
 * (tenant isolation); userId is a filter field in the vector index.
 */
export function buildVectorSearchPipeline(p: VectorSearchParams): PipelineStage[] {
  if (!Types.ObjectId.isValid(p.userId)) throw new Error("vectorSearch needs a valid userId");
  const limit = Math.min(Math.max(p.limit ?? 8, 1), 50);
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(p.userId) };
  if (p.modalities?.length) filter.modality = { $in: p.modalities };
  if (p.documentIds?.length) filter.documentId = { $in: p.documentIds.map((id) => new Types.ObjectId(id)) };
  if (p.excludeChunkIds?.length) filter._id = { $nin: p.excludeChunkIds.map((id) => new Types.ObjectId(id)) };

  return [
    {
      $vectorSearch: {
        index: VECTOR_INDEX,
        path: "embedding",
        queryVector: p.queryVector,
        numCandidates: limit * 20,
        limit,
        filter,
      },
    } as PipelineStage,
    { $project: { ...RESULT_FIELDS, score: { $meta: "vectorSearchScore" } } },
  ];
}

export async function vectorSearch(p: VectorSearchParams): Promise<ScoredChunk[]> {
  return Chunk.aggregate<ScoredChunk>(buildVectorSearchPipeline(p));
}


export type TextSearchParams = Omit<VectorSearchParams, "queryVector" | "excludeChunkIds"> & { query: string };

/**
 * Builds the Atlas Search (full-text) pipeline on `Chunk.text`. Like $vectorSearch it always filters on
 * userId (an objectId field in the `chunk_text` index). Chunks not embedded yet are skipped, as the vector
 * index skips them, so both searches see the same finished chunks.
 */
export function buildTextSearchPipeline(p: TextSearchParams): PipelineStage[] {
  if (!Types.ObjectId.isValid(p.userId)) throw new Error("textSearch needs a valid userId");
  const limit = Math.min(Math.max(p.limit ?? 8, 1), 50);
  const filter: Record<string, unknown>[] = [{ equals: { path: "userId", value: new Types.ObjectId(p.userId) } }];
  if (p.modalities?.length) filter.push({ in: { path: "modality", value: p.modalities } });
  if (p.documentIds?.length) filter.push({ in: { path: "documentId", value: p.documentIds.map((id) => new Types.ObjectId(id)) } });

  return [
    {
      $search: {
        index: TEXT_INDEX,
        compound: { must: [{ text: { query: p.query.slice(0, 500), path: "text" } }], filter },
      },
    } as PipelineStage,
    { $match: { embedding: { $exists: true } } },
    { $limit: limit },
    { $project: { ...RESULT_FIELDS, score: { $meta: "searchScore" } } },
  ];
}

export async function textSearch(p: TextSearchParams): Promise<ScoredChunk[]> {
  if (!p.query.trim()) return [];
  return Chunk.aggregate<ScoredChunk>(buildTextSearchPipeline(p));
}

/** The usual reciprocal rank fusion constant: dampens the gap between the first few ranks. */
export const RRF_K = 60;

/**
 * Reciprocal rank fusion: each chunk scores the sum of 1 / (RRF_K + rank) over the lists it appears in
 * (rank from 1). Ranks are used rather than raw scores, because cosine similarity and BM25 scores aren't
 * comparable. The fused score replaces `score`; ties keep the first list's order.
 */
export function fuseRankings(lists: ScoredChunk[][], limit: number): ScoredChunk[] {
  const fused = new Map<string, { chunk: ScoredChunk; score: number; first: number }>();
  let seen = 0;
  for (const list of lists) {
    list.forEach((chunk, i) => {
      const id = chunk._id.toString();
      const entry = fused.get(id) ?? { chunk, score: 0, first: seen++ };
      entry.score += 1 / (RRF_K + i + 1);
      fused.set(id, entry);
    });
  }
  return [...fused.values()]
    .sort((a, b) => b.score - a.score || a.first - b.first)
    .slice(0, limit)
    .map(({ chunk, score }) => ({ ...chunk, score }));
}

/**
 * Hybrid search: $vectorSearch (meaning) and Atlas Search (exact words: names, codes, numbers) in parallel,
 * fused by rank. Each list fetches twice the limit so a chunk ranked lower in one list can still make the cut.
 */
export async function hybridSearch(p: VectorSearchParams & { query: string }): Promise<ScoredChunk[]> {
  const limit = Math.min(Math.max(p.limit ?? 8, 1), 50);
  const wide = Math.min(limit * 2, 50);
  const [byVector, byText] = await Promise.all([
    vectorSearch({ ...p, limit: wide }),
    textSearch({ userId: p.userId, query: p.query, limit: wide, modalities: p.modalities, documentIds: p.documentIds }),
  ]);
  return fuseRankings([byVector, byText], limit);
}
